import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("credential setup validates key types, real contact and separate extension origins without logging secrets", () => {
  const result = execFileSync(
    "python3",
    [
      "-c",
      `
import importlib.util
s=importlib.util.spec_from_file_location('auth','deploy/product/configure-auth.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
p={'url':'https://abcdefghijklmnopqrst.supabase.co','publishable_key':'sb_publishable_synthetic','secret_key':'sb_secret_synthetic','privacy_contact':'mailto:owner@memoryloop.org'}
assert m.validate(p)==p
closed={**p,'release_audience':'owner_test','owner_subject':'11111111-1111-4111-8111-111111111111'}
del closed['privacy_contact']
assert m.validate(closed)==closed
api_only={k:v for k,v in closed.items()if k!='secret_key'}
assert m.validate(api_only,api_only=True)==api_only
receipt={'format':'memory-loop-confirmed-owner','version':1,'issuer':api_only['url']+'/auth/v1','subject':api_only['owner_subject'],'email_confirmed_at':'2026-11-07T19:00:00Z'}
m.verify_owner_receipt(api_only,receipt)
for change in [{'subject':'22222222-2222-4222-8222-222222222222'},{'issuer':'https://other.supabase.co/auth/v1'},{'email_confirmed_at':''}]:
 try:m.verify_owner_receipt(api_only,{**receipt,**change});raise AssertionError('bad receipt accepted')
 except ValueError:pass
try:m.validate(api_only);raise AssertionError('normal worker mode accepted without secret')
except ValueError:pass
try:m.validate(p,api_only=True);raise AssertionError('public API-only mode accepted')
except ValueError:pass
for change in [{'owner_subject':''},{'owner_subject':'owner@memoryloop.org'},{'release_audience':'public'},{'release_audience':'typo'}]:
 try:m.validate({**closed,**change});raise AssertionError('invalid closed setup accepted')
 except ValueError:pass
for change in [{'url':'http://127.0.0.1'},{'secret_key':'public-key'},{'privacy_contact':'mailto:owner@example.com'},{'extension_origins':['https://evil.test']},{'operator':'bad\\nvalue'}]:
 try:m.validate({**p,**change});raise AssertionError('invalid setup accepted')
 except ValueError:pass
print('ok')
`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.trim(), "ok");
});
import { verifyProviderKeys, activationConfiguration } from "../src/product/operations/activation.mjs";
import { environmentLayout } from "../src/product/operations/environments.mjs";
test("only pinned owner bootstrap can defer unused worker credentials; normal release retains every gate", async () => {
  const layout = environmentLayout("production", "app.example.test");
  const api = {
    NODE_ENV: "production", PRODUCT_WRITE_MODE: "bootstrap", PRODUCT_RELEASE_AUDIENCE: "owner_test",
    PRODUCT_OWNER_AUTH_SUBJECT: "11111111-1111-4111-8111-111111111111",
    PRODUCT_ENVIRONMENT: "production", PRODUCT_PUBLIC_API_URL: layout.publicApiUrl,
    PRODUCT_MEDIA_ROOT: layout.mediaRoot, PRODUCT_DELETION_LEDGER_ROOT: layout.ledgerRoot,
    PRODUCT_BACKUP_ROOT: layout.backupRoot, PRODUCT_HOST: "127.0.0.1", PRODUCT_PORT: String(layout.port),
    PRODUCT_RUNTIME_DATABASE_URL: `postgresql://${layout.apiRole}:synthetic@127.0.0.1/${layout.database}`,
    SUPABASE_URL: "https://auth.example.test", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic",
    PRODUCT_CURSOR_SECRET: "a".repeat(64), PRODUCT_MEDIA_TOKEN_SECRET: "b".repeat(64),
    PRODUCT_CLIENT_SESSION_SECRET: "c".repeat(64), PRODUCT_ACCOUNT_DELETION_ENABLED: "true",
  };
  assert.deepEqual(activationConfiguration(api, { PRODUCT_WRITE_MODE: "bootstrap" }).blockers, []);
  const calls = [];
  await verifyProviderKeys(api, {}, async url => { calls.push(url); return Response.json({}); }, { apiOnly: true });
  assert.deepEqual(calls, [api.SUPABASE_URL + "/auth/v1/settings"]);
  assert.ok(activationConfiguration(api, {}, { SUPABASE_URL: api.SUPABASE_URL }).blockers.includes("SEPARATE_AUTH_PROJECTS_REQUIRED"));
  assert.ok(activationConfiguration(api, { PRODUCT_WRITE_MODE: "normal" }).blockers.includes("WRITE_MODE_MISMATCH"));
  assert.throws(() => activationConfiguration({ ...api, PRODUCT_OWNER_AUTH_SUBJECT: "" }, {}), { code: "INVALID_RELEASE_CONFIG" });
  const normal = { ...api, PRODUCT_WRITE_MODE: "normal" };
  const blocked = activationConfiguration(normal, { PRODUCT_WRITE_MODE: "normal" });
  assert.equal(blocked.bootstrap, false);
  assert.ok(blocked.blockers.includes("worker:SUPABASE_SECRET_KEY"));
  assert.ok(blocked.blockers.includes("SEPARATE_AUTH_PROJECTS_REQUIRED"));
  await assert.rejects(verifyProviderKeys(normal, {}, async () => Response.json({}), { apiOnly: true }), /OWNER_BOOTSTRAP_REQUIRED/);
});
test("closed registration proxy keeps the product upstream and scopes the new routes", () => {
  const result = execFileSync("python3", ["-c", `
import importlib.util
s=importlib.util.spec_from_file_location('proxy','deploy/product/configure-proxy.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
plain=m.site('app.example.test',8877)
assert '@registration' not in plain
closed=m.site('app.example.test',8877,8878)
assert 'reverse_proxy @registration 127.0.0.1:8878' in closed
assert 'reverse_proxy 127.0.0.1:8877' in closed
assert '/auth/confirmed' in closed
assert '/api/v1/*' not in closed
try:m.site('app.example.test',8877,9999);raise AssertionError('unsafe listener accepted')
except ValueError:pass
print('ok')
`], { encoding: "utf8" });
  assert.equal(result.trim(), "ok");
});
test("activation probes only the configured project and never follows a key-bearing redirect", async () => {
  const calls = [];
  const api = {
      SUPABASE_URL: "https://auth.example.test",
      SUPABASE_PUBLISHABLE_KEY: "public-test",
    },
    worker = { SUPABASE_SECRET_KEY: "secret-test" };
  assert.ok(
    await verifyProviderKeys(api, worker, async (url, options) => {
      calls.push({ url, options });
      return new Response("{}");
    }),
  );
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.options.redirect === "error"));
  assert.ok(calls.every((c) => !c.options.headers.Authorization));
  assert.ok(
    calls.every((c) => c.url.startsWith(api.SUPABASE_URL + "/auth/v1/")),
  );
  await assert.rejects(
    () =>
      verifyProviderKeys(
        api,
        worker,
        async () => new Response("{}", { status: 401 }),
      ),
    /PROVIDER_KEYS_UNAVAILABLE/,
  );
});
