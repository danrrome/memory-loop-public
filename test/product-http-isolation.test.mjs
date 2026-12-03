import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { createProductAuthService } from "../src/product/auth/service.mjs";
import { productAuthConfig } from "../src/product/auth/config.mjs";
import { handleProductApi } from "../src/product/api.mjs";
test(
  "real HTTP verifies JWT signatures before accessing an owned PostgreSQL collection",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    let server;
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b");
      const { privateKey, publicKey } = await generateKeyPair("RS256"),
        jwk = {
          ...(await exportJWK(publicKey)),
          kid: "test-key",
          alg: "RS256",
          use: "sig",
        };
      const config = productAuthConfig({
        SUPABASE_URL: f.issuer.replace("/auth/v1", ""),
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_http-test",
      });
      const auth = createProductAuthService({
        pool: f.api,
        config,
        fetcher: async (url) => {
          assert.equal(String(url), config.jwksUrl);
          return Response.json({ keys: [jwk] });
        },
      });
      const token = await new SignJWT({
        role: "authenticated",
        session_id: f.a.identity.sessionId,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer(f.issuer)
        .setSubject(f.a.identity.subject)
        .setAudience("authenticated")
        .setExpirationTime("5m")
        .sign(privateKey);
      server = createServer(
        (request, response) =>
          void handleProductApi(
            request,
            response,
            new URL(request.url, "https://api.example.test"),
            { authService: auth, pool: f.api },
          ),
      );
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const base = `http://127.0.0.1:${server.address().port}`;
      const request = (path, t = token) =>
        fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${t}` } });
      const own = await request(`/api/v1/notes/${a.note.id}`);
      assert.equal(own.status, 200);
      assert.equal((await own.json()).fields.word, "secret-a");
      const foreign = await request(`/api/v1/notes/${b.note.id}`);
      assert.equal(foreign.status, 404);
      assert.equal((await foreign.text()).includes("secret-b"), false);
      assert.equal((await request("/api/v1/me", `${token}x`)).status, 401);
    } finally {
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      await f.close();
    }
  },
);
