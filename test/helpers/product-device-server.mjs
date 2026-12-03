// Synthetic provider identities, real RSA verification and actual PostgreSQL HTTP routes.
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT, decodeJwt } from "jose";
import { isolationFixture } from "./product-isolation-fixture.mjs";
import { establishProductSession } from "../../src/product/auth/accounts.mjs";
import { createProductAuthService } from "../../src/product/auth/service.mjs";
import { productAuthConfig } from "../../src/product/auth/config.mjs";
import { handleProductApi } from "../../src/product/api.mjs";
export async function deviceServer({
  mediaRoot,
  publicApiUrl,
  noteSuggestions,
  clock,
  privacy,
} = {}) {
  const f = await isolationFixture();
  let server;
  try {
    const second = { ...f.a.identity, sessionId: randomUUID() };
    await establishProductSession(f.api, second);
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = {
      ...(await exportJWK(publicKey)),
      kid: "device-test",
      alg: "RS256",
      use: "sig",
    };
    const config = productAuthConfig({
      SUPABASE_URL: f.issuer.replace("/auth/v1", ""),
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_device-test",
    });
    const auth = createProductAuthService({
      pool: f.api,
      config,
      fetcher: async (url, init) => {
        if (String(url) === config.jwksUrl)
          return Response.json({ keys: [jwk] });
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
        if (
          String(url) ===
          config.origin + "/auth/v1/token?grant_type=password"
        ) {
          const body = JSON.parse(init.body);
          if (
            body.password !== "synthetic-password" ||
            !["a@example.test", "b@example.test"].includes(body.email)
          )
            return Response.json({ error: "invalid" }, { status: 400 });
          return Response.json({
            access_token: await token({
              ...(body.email === "a@example.test"
                ? f.a.identity
                : f.b.identity),
              sessionId: randomUUID(),
            }),
          });
        }
        if (String(url) === config.origin + "/auth/v1/logout?scope=local")
          return new Response(null, { status: 204 });
        throw Error("Unexpected provider URL");
      },
    });
    async function token(identity) {
      return new SignJWT({
        role: "authenticated",
        session_id: identity.sessionId,
      })
        .setProtectedHeader({ alg: "RS256", kid: "device-test" })
        .setIssuer(f.issuer)
        .setSubject(identity.subject)
        .setAudience("authenticated")
        .setExpirationTime("10m")
        .sign(privateKey);
    }
    const tokens = await Promise.all([
      token(f.a.identity),
      token(second),
      token(f.b.identity),
    ]);
    server = createServer((req, res) => {
      void handleProductApi(req, res, new URL(req.url, "http://local.test"), {
        authService: auth,
        pool: f.api,
        mediaRoot,
        publicApiUrl,
        noteSuggestions,
        privacy,
        ...(clock ? { clock } : {}),
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return {
      base: `http://127.0.0.1:${server.address().port}/api/v1`,
      tokens,
      f,
      async close() {
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
        await f.close();
      },
    };
  } catch (e) {
    if (server) server.close();
    await f.close();
    throw e;
  }
}
