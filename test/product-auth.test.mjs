import test from "node:test";
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { productAuthConfig, productReleaseConfig } from "../src/product/auth/config.mjs";
import { createProductAuthService } from "../src/product/auth/service.mjs";
import { createSupabaseTokenVerifier, fetchConfirmedSupabaseUser } from "../src/product/auth/jwt.mjs";

const sessionId = "a1f0f5c6-97b4-4f5e-a3c1-7bfefed77201";
const subject = "26d1ca8b-f2bf-42ab-8e0d-f029abc8a6c5";

test("closed owner test fails closed and rejects a different signed subject before database access", async () => {
  assert.equal(productReleaseConfig({}).audience, "public");
  for (const env of [
    { PRODUCT_RELEASE_AUDIENCE: "test" },
    { PRODUCT_RELEASE_AUDIENCE: "owner_test" },
    { PRODUCT_RELEASE_AUDIENCE: "owner_test", PRODUCT_OWNER_AUTH_SUBJECT: "owner@example.test" },
  ]) assert.throws(() => productReleaseConfig(env), { code: "INVALID_RELEASE_CONFIG" });
  const env = { PRODUCT_RELEASE_AUDIENCE: "owner_test", PRODUCT_OWNER_AUTH_SUBJECT: subject };
  const auth = createProductAuthService({
    env, config: config(),
    pool: { connect() { assert.fail("Foreign identity reached the database"); } },
    verifyToken: async () => ({ subject: "00000000-0000-4000-8000-000000000001", email: "owner@example.test" }),
    fetcher: async () => { assert.fail("Foreign identity reached provider confirmation"); },
  });
  for (const method of ["verifyAccessToken", "establishSession", "getProfile", "revokeSession", "resolveUser"])
    await assert.rejects(auth[method]("synthetic-token"), { code: "OWNER_TEST_ONLY" });
  const owner = createProductAuthService({
    env, config: config(), verifyToken: async () => ({ subject }),
    fetcher: async () => Response.json({ id: subject, email: "owner@example.test", email_confirmed_at: null }),
  });
  assert.equal((await owner.verifyAccessToken("synthetic-token")).subject, subject);
  await assert.rejects(owner.establishSession("synthetic-token"), { code: "EMAIL_NOT_CONFIRMED" });
});

function config() {
  return productAuthConfig({
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local-test",
  }, { allowLocalHttp: true });
}

async function makeToken(privateKey, options = {}) {
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  return new SignJWT({ role: "authenticated", session_id: sessionId, email: "learner@example.test", ...options.claims })
    .setProtectedHeader({ alg: options.alg || "RS256", kid: options.kid || "local-auth-key", typ: "JWT" })
    .setIssuer(options.issuer || config().issuer)
    .setAudience(options.audience || "authenticated")
    .setSubject(options.subject || subject)
    .setIssuedAt(now - 1)
    .setExpirationTime(options.exp ?? now + 300)
    .sign(privateKey);
}

test("auth config requires a public Supabase URL and rejects secrets or production HTTP", () => {
  assert.throws(() => productAuthConfig({}), { code: "AUTH_NOT_CONFIGURED" });
  for (const env of [
    { SUPABASE_URL: "http://auth.example.test", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" },
    { SUPABASE_URL: "https://auth.example.test/path", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" },
    { SUPABASE_URL: "https://auth.example.test", SUPABASE_PUBLISHABLE_KEY: "service_role-secret" },
    { SUPABASE_URL: "https://auth.example.test", SUPABASE_PUBLISHABLE_KEY: "sb_secret_never-client" },
  ]) assert.throws(() => productAuthConfig(env), { code: "INVALID_AUTH_CONFIG" });
  assert.equal(config().issuer, "http://127.0.0.1:54321/auth/v1");
});

test("asymmetric Supabase JWT verifies signature, issuer, audience, expiry and identity claims", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "local-auth-key", alg: "RS256", use: "sig" };
  const nowSeconds = Math.floor(Date.now() / 1000);
  const fetcher = async url => {
    assert.equal(String(url), config().jwksUrl);
    return Response.json({ keys: [jwk] });
  };
  const verify = createSupabaseTokenVerifier(config(), { fetcher, now: () => nowSeconds * 1000 });
  const token = await makeToken(privateKey, { nowSeconds });
  assert.deepEqual(await verify(token), {
    issuer: config().issuer,
    subject,
    sessionId,
    expiresAt: new Date((nowSeconds + 300) * 1000).toISOString(),
    email: "learner@example.test",
  });
  for (const badToken of [
    await makeToken(privateKey, { nowSeconds, issuer: "https://other.example/auth/v1" }),
    await makeToken(privateKey, { nowSeconds, audience: "anon" }),
    await makeToken(privateKey, { nowSeconds, exp: nowSeconds - 20 }),
    await makeToken(privateKey, { nowSeconds, claims: { role: "anon" } }),
    await makeToken(privateKey, { nowSeconds, claims: { is_anonymous: true } }),
  ]) await assert.rejects(verify(badToken), { code: "INVALID_AUTH_TOKEN" });
  await assert.rejects(verify(`${token}x`), { code: "INVALID_AUTH_TOKEN" });
  await assert.rejects(verify("not-a-jwt"), { code: "INVALID_AUTH_TOKEN" });
});

test("legacy HS256 is accepted only after Supabase Auth validates the bearer token", async () => {
  const signingKey = new TextEncoder().encode("test-only-legacy-signing-secret-32-bytes");
  const token = await makeToken(signingKey, { alg: "HS256" });
  const seen = [];
  const verify = createSupabaseTokenVerifier(config(), {
    fetcher: async (url, options) => {
      seen.push({ url: String(url), authorization: options.headers.Authorization, apikey: options.headers.apikey });
      return Response.json({ id: subject, email: "learner@example.test" });
    },
  });
  const identity = await verify(token);
  assert.equal(identity.subject, subject);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, config().userUrl);
  assert.equal(seen[0].authorization, `Bearer ${token}`);
  assert.equal(seen[0].apikey, "sb_publishable_local-test");
  const reject = createSupabaseTokenVerifier(config(), {
    fetcher: async () => Response.json({ message: "invalid" }, { status: 401 }),
  });
  await assert.rejects(reject(token), { code: "INVALID_AUTH_TOKEN" });
});

test("provider transport failures do not expose tokens or provider response bodies", async () => {
  const signingKey = new TextEncoder().encode("test-only-legacy-signing-secret-32-bytes");
  const token = await makeToken(signingKey, { alg: "HS256" });
  const verify = createSupabaseTokenVerifier(config(), { fetcher: async () => { throw Error(`leak ${token}`); } });
  await assert.rejects(verify(token), error => {
    assert.equal(error.code, "AUTH_PROVIDER_UNAVAILABLE");
    assert.equal(error.message.includes(token), false);
    return true;
  });
});

test("account bootstrap requires Supabase to confirm the same email identity", async () => {
  const identity = { subject, email: null };
  const fetcher = async (url, options) => {
    assert.equal(String(url), config().userUrl);
    assert.equal(options.headers.Authorization, "Bearer test-access-token");
    return Response.json({ id: subject, email: "learner@example.test", email_confirmed_at: "2026-10-09T12:00:00Z" });
  };
  assert.deepEqual(
    await fetchConfirmedSupabaseUser("test-access-token", identity, config(), { fetcher }),
    { email: "learner@example.test", emailConfirmedAt: "2026-10-09T12:00:00.000Z" },
  );
  await assert.rejects(fetchConfirmedSupabaseUser("test-access-token", identity, config(), {
    fetcher: async () => Response.json({ id: subject, email: "learner@example.test", email_confirmed_at: null }),
  }), { code: "EMAIL_NOT_CONFIRMED" });
  await assert.rejects(fetchConfirmedSupabaseUser("test-access-token", identity, config(), {
    fetcher: async () => Response.json({ id: "00000000-0000-4000-8000-000000000001", email: "other@example.test", email_confirmed_at: "2026-10-09T12:00:00Z" }),
  }), { code: "INVALID_AUTH_TOKEN" });
});
