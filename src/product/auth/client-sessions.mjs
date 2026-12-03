import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { decodeJwt } from "jose";
import { withProductTransaction } from "../database.mjs";
import { assertRuntimeRole } from "../runtime-role.mjs";
import { withUserTransaction, setRequestOwner } from "../user-transaction.mjs";
import { createVerifiedUserContext } from "../user-context.mjs";
import { ProductAuthError } from "./config.mjs";
import { ProductApiError } from "../errors.mjs";
import { readProfile } from "../profile.mjs";
const invalid = () => new ProductAuthError("INVALID_AUTH_TOKEN");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const validToken = (t) =>
  typeof t === "string" && /^mlc_[A-Za-z0-9_-]{43}$/.test(t);
const equal = (a, b) =>
  typeof a === "string" &&
  a.length === b.length &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
export function createClientSessionService({
  pool,
  authService,
  config,
  env = process.env,
  fetcher = fetch,
  clock = () => Date.now(),
}) {
  if (!/^[a-f0-9]{64}$/i.test(env.PRODUCT_CLIENT_SESSION_SECRET || ""))
    throw new ProductAuthError("AUTH_NOT_CONFIGURED");
  const key = Buffer.from(env.PRODUCT_CLIENT_SESSION_SECRET, "hex");
  const origin = new URL(env.PRODUCT_PUBLIC_API_URL || "");
  if (
    origin.pathname !== "/api/v1" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
      ))
  )
    throw new ProductAuthError("INVALID_AUTH_CONFIG");
  const cookieName =
    origin.protocol === "https:" ? "__Host-memory_loop" : "memory_loop_dev";
  const csrf = (token) =>
    createHmac("sha256", key)
      .update("csrf:" + token)
      .digest("base64url");
  const buckets = new Map();
  const resolutions = new Map();
  function encrypt(tokens, id) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(id));
    const bytes = Buffer.concat([
      cipher.update(JSON.stringify(tokens)),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString(
      "base64url",
    );
  }
  function decrypt(vault, id) {
    try {
      const all = Buffer.from(vault, "base64url"),
        cipher = createDecipheriv("aes-256-gcm", key, all.subarray(0, 12));
      cipher.setAAD(Buffer.from(id));
      cipher.setAuthTag(all.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          cipher.update(all.subarray(28)),
          cipher.final(),
        ]).toString(),
      );
    } catch {
      throw invalid();
    }
  }
  async function grant(type, body) {
    let response;
    try {
      response = await fetcher(config.issuer + "/token?grant_type=" + type, {
        method: "POST",
        headers: {
          apikey: config.publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new ProductAuthError("AUTH_PROVIDER_UNAVAILABLE");
    }
    if (response.status >= 500 || response.status === 429)
      throw new ProductAuthError("AUTH_PROVIDER_UNAVAILABLE");
    if (!response.ok) throw invalid();
    let value;
    try {
      const raw = await response.text();
      if (raw.length > 128000) throw Error();
      value = JSON.parse(raw);
    } catch {
      throw invalid();
    }
    if (
      typeof value.access_token !== "string" ||
      value.access_token.length > 16384 ||
      typeof value.refresh_token !== "string" ||
      value.refresh_token.length > 16384
    )
      throw invalid();
    return {
      access_token: value.access_token,
      refresh_token: value.refresh_token,
    };
  }
  async function capability(token, action) {
    if (!validToken(token)) throw invalid();
    return withProductTransaction(pool, async (c) => {
      await assertRuntimeRole(c);
      await setRequestOwner(c, "");
      await c.query(
        "SELECT set_config('memory_loop.client_token_hash',$1,true)",
        [hash(token)],
      );
      const {
        rows: [row],
      } = await c.query(
        "SELECT * FROM product.client_sessions WHERE token_hash=$1 FOR UPDATE",
        [hash(token)],
      );
      if (!row) throw invalid();
      return action(c, row);
    });
  }
  function sameOrigin(request) {
    if (request.headers.origin !== origin.origin)
      throw new ProductApiError("FORBIDDEN");
  }
  function cookieToken(request) {
    const matches = String(request.headers.cookie || "")
      .split(";")
      .map((v) => v.trim())
      .filter((v) => v.startsWith(cookieName + "="));
    if (matches.length > 1) throw invalid();
    return matches[0]?.slice(cookieName.length + 1) || null;
  }
  const cookie = (token, clear = false) =>
    `${cookieName}=${clear ? "" : token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${clear ? 0 : 7 * 86400}${origin.protocol === "https:" ? "; Secure" : ""}`;
  return Object.freeze({
    origin: origin.origin,
    cookieName,
    cookie,
    cookieToken,
    sameOrigin,
    async login({ email, password, kind, address = "" }) {
      if (
        !["web", "extension"].includes(kind) ||
        typeof email !== "string" ||
        email.length > 254 ||
        !email.includes("@") ||
        typeof password !== "string" ||
        !password ||
        password.length > 1024
      )
        throw new ProductApiError("INVALID_REQUEST");
      const now = clock();
      for (const [k, v] of buckets) if (v.until < now) buckets.delete(k);
      for (const identity of [
        "email:" + email.trim().toLowerCase(),
        "address:" + address,
      ]) {
        const k = hash(identity),
          bucket = buckets.get(k) || { count: 0, until: now + 15 * 60000 };
        if (bucket.count >= 20 || buckets.size > 5000)
          throw new ProductApiError("RATE_LIMITED");
        bucket.count++;
        buckets.set(k, bucket);
      }
      const tokens = await grant("password", { email: email.trim(), password }),
        profile = await authService.establishSession(tokens.access_token),
        context = await authService.resolveUser(tokens.access_token),
        id = randomUUID(),
        token = "mlc_" + randomBytes(32).toString("base64url"),
        expires = new Date(now + 7 * 86400000).toISOString();
      await withUserTransaction(pool, context, (c) =>
        c.query(
          "INSERT INTO product.client_sessions(id,user_id,auth_issuer,auth_subject,provider_session_id,kind,token_hash,vault,provider_expires_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [
            id,
            context.userId,
            context.issuer,
            context.subject,
            context.sessionId,
            kind,
            hash(token),
            encrypt(tokens, id),
            new Date(decodeJwt(tokens.access_token).exp * 1000).toISOString(),
            expires,
          ],
        ),
      );
      return { token, profile, csrf: csrf(token), expires_at: expires };
    },
    async resolve(token, kind, request) {
      if (!validToken(token)) throw invalid();
      if (
        kind === "web" &&
        request &&
        !["GET", "HEAD"].includes(request.method)
      ) {
        sameOrigin(request);
        if (!equal(String(request.headers["x-csrf-token"] || ""), csrf(token)))
          throw new ProductApiError("FORBIDDEN");
      }
      // Concurrent reads share only the in-flight verification, never a persistent
      // authorization cache. Every actual API transaction still rechecks revocation.
      const resolutionKey = kind + ":" + hash(token);
      if (resolutions.has(resolutionKey)) return resolutions.get(resolutionKey);
      const promise = capability(token, async (c, row) => {
        if (
          row.revoked_at ||
          new Date(row.expires_at).getTime() <= clock() ||
          row.kind !== kind
        )
          throw invalid();
        if (
          kind === "web" &&
          request &&
          !["GET", "HEAD"].includes(request.method)
        ) {
          sameOrigin(request);
          if (
            !equal(String(request.headers["x-csrf-token"] || ""), csrf(token))
          )
            throw new ProductApiError("FORBIDDEN");
        }
        // Use this transaction's connection throughout. Nested pool acquisition
        // would deadlock when all connections wait on the same capability row.
        await setRequestOwner(c, row.user_id);
        await c.query(
          "SELECT set_config('memory_loop.auth_issuer',$1,true),set_config('memory_loop.auth_subject',$2,true),set_config('memory_loop.session_id',$3,true)",
          [row.auth_issuer, row.auth_subject, row.provider_session_id],
        );
        const {
          rows: [active],
        } = await c.query(
          "SELECT u.status,s.revoked_at,s.expires_at FROM product.users u JOIN product.sessions s ON s.user_id=u.id WHERE u.id=$1 AND s.auth_issuer=$2 AND s.provider_session_id=$3",
          [row.user_id, row.auth_issuer, row.provider_session_id],
        );
        if (!active || active.revoked_at) throw invalid();
        if (active.status !== "active")
          throw new ProductAuthError("ACCOUNT_UNAVAILABLE");
        let tokens = decrypt(row.vault, row.id);
        const refreshing =
          new Date(row.provider_expires_at).getTime() <= clock() + 60000;
        if (refreshing) {
          tokens = await grant("refresh_token", {
            refresh_token: tokens.refresh_token,
          });
        }
        const verified = await authService.verifyAccessToken(
          tokens.access_token,
          { confirmed: refreshing },
        );
        if (
          verified.issuer !== row.auth_issuer ||
          verified.subject !== row.auth_subject ||
          verified.sessionId !== row.provider_session_id
        )
          throw invalid();
        if (refreshing) {
          await c.query(
            "UPDATE product.sessions SET expires_at=GREATEST(expires_at,$3),last_seen_at=now() WHERE auth_issuer=$1 AND provider_session_id=$2 AND revoked_at IS NULL",
            [row.auth_issuer, row.provider_session_id, verified.expiresAt],
          );
          await c.query(
            "UPDATE product.client_sessions SET vault=$2,provider_expires_at=$3 WHERE id=$1",
            [row.id, encrypt(tokens, row.id), verified.expiresAt],
          );
        } else if (new Date(active.expires_at).getTime() <= clock())
          throw invalid();
        return {
          context: createVerifiedUserContext({
            ...verified,
            userId: row.user_id,
            clientKind: row.kind,
            clientSessionId: row.id,
          }),
          profile: await readProfile(c, { userId: row.user_id }),
          csrf: csrf(token),
          expires_at: new Date(row.expires_at).toISOString(),
        };
      });
      resolutions.set(resolutionKey, promise);
      try {
        return await promise;
      } finally {
        if (resolutions.get(resolutionKey) === promise)
          resolutions.delete(resolutionKey);
      }
    },
    async logout(token, kind, request) {
      return capability(token, async (c, row) => {
        if (row.kind !== kind) throw invalid();
        if (kind === "web") {
          sameOrigin(request);
          if (
            !equal(String(request.headers["x-csrf-token"] || ""), csrf(token))
          )
            throw new ProductApiError("FORBIDDEN");
        }
        await setRequestOwner(c, row.user_id);
        await c.query(
          "SELECT set_config('memory_loop.auth_issuer',$1,true),set_config('memory_loop.auth_subject',$2,true),set_config('memory_loop.session_id',$3,true)",
          [row.auth_issuer, row.auth_subject, row.provider_session_id],
        );
        await c.query(
          "UPDATE product.sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE auth_issuer=$1 AND provider_session_id=$2",
          [row.auth_issuer, row.provider_session_id],
        );
        await c.query(
          "UPDATE product.client_sessions SET revoked_at=COALESCE(revoked_at,now()),vault=NULL WHERE id=$1",
          [row.id],
        );
        return true;
      });
    },
    async requestUser(request) {
      const token = cookieToken(request),
        bearer = /^Bearer (mlc_[A-Za-z0-9_-]+)$/.exec(
          String(request.headers.authorization || ""),
        )?.[1];
      if (token && request.headers.authorization) throw invalid();
      if (token) {
        const context = (await this.resolve(token, "web", request)).context;
        if (
          request.headers["x-memory-loop-account"] &&
          request.headers["x-memory-loop-account"] !== context.userId
        )
          throw invalid();
        return context;
      }
      if (bearer)
        return (await this.resolve(bearer, "extension", request)).context;
      return null;
    },
  });
}
