import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT, decodeJwt } from "jose";
import { isolationFixture } from "./product-isolation-fixture.mjs";
import { productAuthConfig } from "../../src/product/auth/config.mjs";
import { createProductAuthService } from "../../src/product/auth/service.mjs";
import { createClientSessionService } from "../../src/product/auth/client-sessions.mjs";
import { createProductServer } from "../../src/product/server.mjs";
export async function clientFixture({
  extensionOrigins: extraOrigins = [],
  privacy,
} = {}) {
  const f = await isolationFixture(),
    root = await mkdtemp(join(tmpdir(), "memory-loop-clients-")),
    http = createServer();
  let app;
  try {
    await f.admin.query(
      "UPDATE product.user_settings SET external_ai_allowed=true,ai_consent_version='2026-10-19',ai_consent_at=now() WHERE user_id=ANY($1::uuid[])",
      [[f.a.profile.id, f.b.profile.id]],
    );
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const origin = `http://127.0.0.1:${http.address().port}`,
      base = origin + "/api/v1";
    const { privateKey, publicKey } = await generateKeyPair("RS256"),
      jwk = {
        ...(await exportJWK(publicKey)),
        kid: "client-fixture",
        alg: "RS256",
        use: "sig",
      },
      config = productAuthConfig({
        SUPABASE_URL: f.issuer.replace("/auth/v1", ""),
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_client_fixture",
      }),
      refreshes = new Map(),
      calls = { password: 0, refresh: 0 };
    async function token(identity) {
      return new SignJWT({
        role: "authenticated",
        session_id: identity.sessionId,
      })
        .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
        .setIssuer(identity.issuer)
        .setSubject(identity.subject)
        .setAudience("authenticated")
        .setExpirationTime("10m")
        .sign(privateKey);
    }
    const fetcher = async (url, init) => {
      if (String(url) === config.jwksUrl) return Response.json({ keys: [jwk] });
      if (String(url) === config.userUrl) {
        const claims = decodeJwt(
          new Headers(init.headers).get("Authorization").slice(7),
        );
        return Response.json({
          id: claims.sub,
          email: "synthetic@example.test",
          email_confirmed_at: new Date().toISOString(),
        });
      }
      if (String(url).includes("/token?grant_type=")) {
        const body = JSON.parse(init.body);
        let identity;
        if (String(url).endsWith("password")) {
          calls.password++;
          if (
            body.password !== "synthetic-password" ||
            !["a@example.test", "b@example.test"].includes(body.email)
          )
            return Response.json({ error: "invalid" }, { status: 400 });
          identity = {
            ...(body.email.startsWith("a") ? f.a : f.b).identity,
            sessionId: randomUUID(),
          };
        } else {
          calls.refresh++;
          identity = refreshes.get(body.refresh_token);
          refreshes.delete(body.refresh_token);
          if (!identity)
            return Response.json({ error: "invalid" }, { status: 400 });
        }
        const refresh_token = "synthetic-refresh-" + randomUUID();
        refreshes.set(refresh_token, identity);
        return Response.json({
          access_token: await token(identity),
          refresh_token,
        });
      }
      throw Error("Unexpected synthetic provider URL");
    };
    const env = {
        PRODUCT_CLIENT_SESSION_SECRET: "aa".repeat(32),
        PRODUCT_PUBLIC_API_URL: base,
      },
      authService = createProductAuthService({ pool: f.api, config, fetcher }),
      clientSessions = createClientSessionService({
        pool: f.api,
        authService,
        config,
        env,
        fetcher,
      });
    const extensionOrigins = [
      ...extraOrigins,
      "chrome-extension://" + "a".repeat(32),
      "moz-extension://11111111-1111-4111-8111-111111111111",
    ];
    app = createProductServer({
      pool: f.api,
      authService,
      clientSessions,
      mediaRoot: root,
      publicApiUrl: base,
      extensionOrigins,
      privacy,
    });
    http.on("request", app.listeners("request")[0]);
    return {
      f,
      base,
      origin,
      mediaRoot: root,
      calls,
      clientSessions,
      authService,
      extensionOrigins,
      token,
      async request(
        path,
        {
          method = "GET",
          body,
          cookie,
          csrf,
          bearer,
          headers = {},
          binary,
        } = {},
      ) {
        return fetch(base + path, {
          method,
          headers: {
            ...(body ? { "Content-Type": "application/json" } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
            ...(csrf ? { "X-CSRF-Token": csrf } : {}),
            ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
            Origin: origin,
            ...headers,
          },
          ...(binary
            ? { body: binary }
            : body
              ? { body: JSON.stringify(body) }
              : {}),
        });
      },
      async login(kind = "web", account = "a") {
        const response = await fetch(base + "/auth/" + kind + "/session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: kind === "web" ? origin : extensionOrigins[0],
            "X-Memory-Loop-Extension": "Memory-Loop-Capture/2",
          },
          body: JSON.stringify({
            email: account + "@example.test",
            password: "synthetic-password",
          }),
        });
        const value = await response.json();
        if (!response.ok)
          throw Error("Synthetic login failed: " + JSON.stringify(value));
        return {
          ...value,
          cookie: response.headers.get("set-cookie")?.split(";")[0],
          cookieHeader: response.headers.get("set-cookie"),
        };
      },
      async close() {
        http.closeAllConnections();
        await new Promise((r) => http.close(r));
        await f.close();
        await rm(root, { recursive: true, force: true });
      },
    };
  } catch (e) {
    http.closeAllConnections();
    await new Promise((r) => http.close(r));
    await f.close();
    await rm(root, { recursive: true, force: true });
    throw e;
  }
}
