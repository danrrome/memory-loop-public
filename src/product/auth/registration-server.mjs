import { createServer } from "node:http";
import { readFile, lstat, open, rename, unlink } from "node:fs/promises";
import { resolve, dirname, join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { productAuthConfig } from "./config.mjs";

const publicRoot = fileURLToPath(new URL("../../../public/product/", import.meta.url));
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const emailOf = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const failed = (code, status = 400) => Object.assign(Error(code), { code, status });

// Closed owner provisioning uses only the publishable key. It never reads the
// collection or creates an application session before the product API is ready.
export function registrationConfig(env, { allowLocalHttp = false } = {}) {
  const auth = productAuthConfig(env, { allowLocalHttp });
  const url = new URL(env.REGISTRATION_PUBLIC_ORIGIN);
  const local = allowLocalHttp && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  const ownerEmail = emailOf(env.REGISTRATION_OWNER_EMAIL);
  if ((url.protocol !== "https:" && !local) || url.origin !== env.REGISTRATION_PUBLIC_ORIGIN ||
      !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(ownerEmail) || ownerEmail.length > 254 ||
      !isAbsolute(env.REGISTRATION_STATE_ROOT || "")) throw Error("REGISTRATION_CONFIG_REQUIRED");
  return Object.freeze({ auth, origin: url.origin, ownerEmail, stateRoot: env.REGISTRATION_STATE_ROOT,
    redirect: url.origin + "/auth/confirmed" });
}

async function recordOwner(config, user) {
  const root = await lstat(config.stateRoot);
  if (!root.isDirectory() || root.isSymbolicLink()) throw failed("STATE_UNAVAILABLE", 503);
  const path = join(config.stateRoot, "confirmed-owner.json");
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw failed("STATE_UNAVAILABLE", 503);
    const prior = JSON.parse(await readFile(path, "utf8"));
    if (prior.subject !== user.id || prior.issuer !== config.auth.issuer)
      throw failed("OWNER_IDENTITY_CHANGED", 409);
    return;
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  const temp = path + "." + randomUUID();
  const file = await open(temp, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify({ format: "memory-loop-confirmed-owner", version: 1,
      issuer: config.auth.issuer, subject: user.id,
      email_confirmed_at: user.email_confirmed_at,
      verified_at: new Date().toISOString() }) + "\n");
    await file.sync();
  } finally { await file.close(); }
  try { await rename(temp, path); }
  finally { await unlink(temp).catch(() => {}); }
  const directory = await open(config.stateRoot, "r");
  try { await directory.sync(); } finally { await directory.close(); }
}

async function jsonBody(request) {
  let size = 0, chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 20000) throw failed("BODY_TOO_LARGE", 413);
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw failed("INVALID_REQUEST"); }
  if (!body || Array.isArray(body) || typeof body !== "object") throw failed("INVALID_REQUEST");
  return body;
}

const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const assets = new Map([
  ["/auth/register", ["register.html", "text/html; charset=utf-8"]],
  ["/auth/confirmed", ["register.html", "text/html; charset=utf-8"]],
  ["/auth/register.js", ["register.js", "text/javascript; charset=utf-8"]],
  ["/auth/style.css", ["privacy.css", "text/css; charset=utf-8"]],
]);

export function createRegistrationHandler({ config, fetcher = fetch, clock = () => Date.now(), assetsRoot = publicRoot }) {
  const rates = new Map();
  // Serialize the small provisioning receipt so concurrent callbacks cannot
  // replace a different subject, even if the owner email changes provider IDs.
  let recording = Promise.resolve();
  function limit(request, path) {
    const now = clock();
    for (const [key, entry] of rates) if (entry.until <= now) rates.delete(key);
    const ip = String(request.headers["x-forwarded-for"] || request.socket.remoteAddress).split(",")[0].trim();
    const key = path + ":" + createHash("sha256").update(ip).digest("hex");
    const entry = rates.get(key) || { count: 0, until: now + 15 * 60000 };
    if (entry.count >= 8 || (!rates.has(key) && rates.size >= 1024)) throw failed("RATE_LIMITED", 429);
    entry.count++; rates.set(key, entry);
  }
  async function provider(path, body, token) {
    let response;
    try {
      response = await fetcher(config.auth.origin + "/auth/v1" + path, {
        method: body === undefined ? "GET" : "POST", redirect: "error",
        headers: { apikey: config.auth.publishableKey,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: "Bearer " + token } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(path.startsWith("/logout") ? 3000 : 20000),
      });
    } catch { throw failed("PROVIDER_UNAVAILABLE", 503); }
    if (!response.ok) {
      await response.body?.cancel();
      throw failed(response.status === 429 ? "RATE_LIMITED" : "PROVIDER_REJECTED", response.status === 429 ? 429 : 502);
    }
    const raw = await response.text();
    if (raw.length > 65536) throw failed("PROVIDER_REJECTED", 502);
    try { return raw ? JSON.parse(raw) : {}; } catch { throw failed("PROVIDER_REJECTED", 502); }
  }
  return async (request, response) => {
    const send = (status, value) => {
      response.writeHead(status, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(value));
    };
    try {
      const url = new URL(request.url, config.origin);
      if (request.headers.host !== new URL(config.origin).host) throw failed("INVALID_HOST", 421);
      if (request.method === "GET" && url.pathname === "/auth/api/health") return send(200, { ok: true });
      if (["GET", "HEAD"].includes(request.method) && assets.has(url.pathname)) {
        const [name, type] = assets.get(url.pathname);
        const data = await readFile(join(assetsRoot, name));
        response.writeHead(200, { ...headers, "Content-Type": type });
        return response.end(request.method === "HEAD" ? undefined : data);
      }
      if (request.method !== "POST" || !["/auth/api/signup", "/auth/api/resend", "/auth/api/confirm"].includes(url.pathname))
        return send(404, { error: "NOT_FOUND" });
      if (request.headers.origin !== config.origin || request.headers["content-type"]?.split(";")[0].trim() !== "application/json")
        throw failed("INVALID_ORIGIN", 403);
      limit(request, url.pathname);
      const body = await jsonBody(request);
      if (url.pathname === "/auth/api/confirm") {
        if (Object.keys(body).join() !== "accessToken" || typeof body.accessToken !== "string" || body.accessToken.length < 20 || body.accessToken.length > 16384)
          throw failed("INVALID_REQUEST");
        // /user validates the bearer with Supabase itself; no decoded, unverified
        // JWT claims are used as evidence of ownership or email confirmation.
        const user = await provider("/user", undefined, body.accessToken);
        if (!uuid.test(user?.id || "") || emailOf(user.email) !== config.ownerEmail || user.is_anonymous === true ||
            typeof user.email_confirmed_at !== "string" || !Number.isFinite(Date.parse(user.email_confirmed_at)))
          throw failed("CONFIRMATION_FAILED", 403);
        const save = recording.then(() => recordOwner(config, user));
        recording = save.catch(() => {});
        await save;
        await provider("/logout?scope=local", {}, body.accessToken).catch(() => {});
        body.accessToken = "";
        return send(200, { confirmed: true });
      }
      const signup = url.pathname.endsWith("signup");
      const allowed = signup ? ["email", "password"] : ["email"];
      if (Object.keys(body).some(key => !allowed.includes(key)) || !allowed.every(key => typeof body[key] === "string")) throw failed("INVALID_REQUEST");
      const email = emailOf(body.email);
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 254 || (signup && (body.password.length < 8 || body.password.length > 128)))
        throw failed("INVALID_REQUEST");
      // Other addresses receive the same neutral acknowledgement, but are never
      // sent to Auth. The private allowed email is not included in public assets.
      if (email === config.ownerEmail) {
        const result = await provider((signup ? "/signup" : "/resend") + "?redirect_to=" + encodeURIComponent(config.redirect),
          signup ? { email, password: body.password } : { email, type: "signup" });
        if (result.access_token || result.session) throw failed("CONFIRMATION_MUST_BE_ENABLED", 503);
      }
      body.password = "";
      return send(202, { accepted: true });
    } catch (error) {
      // Never send provider bodies, passwords, token-bearing URLs, or raw errors.
      return send(error.status || 503, { error: error.status ? error.code : "REGISTRATION_UNAVAILABLE" });
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = registrationConfig(process.env);
  const port = Number(process.env.REGISTRATION_PORT || 8878);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("INVALID_REGISTRATION_PORT");
  const server = createServer(createRegistrationHandler({ config }));
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.maxHeadersCount = 40;
  server.listen(port, "127.0.0.1", () => console.log("Memory Loop registration ready"));
}
