import test from "node:test";
import assert from "node:assert/strict";
import { configurationReadiness } from "../src/product/operations/preflight.mjs";
import { environmentLayout } from "../src/product/operations/environments.mjs";
const config = () => {
  const x = environmentLayout("production", "app.example.test");
  return {
    PRODUCT_ENVIRONMENT: x.name,
    PRODUCT_PUBLIC_API_URL: x.publicApiUrl,
    PRODUCT_MEDIA_ROOT: x.mediaRoot,
    PRODUCT_DELETION_LEDGER_ROOT: x.ledgerRoot,
    PRODUCT_BACKUP_ROOT: x.backupRoot,
    PRODUCT_RUNTIME_DATABASE_URL: `postgresql://${x.apiRole}:secret@127.0.0.1/${x.database}`,
    PRODUCT_HOST: "127.0.0.1",
    PRODUCT_PORT: String(x.port),
    SUPABASE_URL: "https://auth.example.test",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic",
    PRODUCT_CURSOR_SECRET: "c".repeat(32),
    PRODUCT_MEDIA_TOKEN_SECRET: "m".repeat(32),
    PRODUCT_CLIENT_SESSION_SECRET: "s".repeat(32),
    PRODUCT_PRIVACY_CONTACT: "mailto:operator@example.test",
    PRODUCT_ACCOUNT_DELETION_ENABLED: "true",
  };
};
test("service preflight reports only missing configuration names and refuses mixed environments", () => {
  assert.ok(configurationReadiness(config()).ok);
  const missing = configurationReadiness({});
  assert.ok(!missing.ok);
  assert.ok(missing.blockers.includes("SUPABASE_URL"));
  const bad = config();
  bad.PRODUCT_MEDIA_ROOT = "/opt/english-srs/data/media";
  bad.PRODUCT_RUNTIME_DATABASE_URL =
    "postgresql://postgres:never-print-me@127.0.0.1/memory_loop_staging";
  const report = configurationReadiness(bad);
  assert.ok(!report.ok);
  assert.doesNotMatch(JSON.stringify(report), /never-print-me|postgresql:\/\//);
  assert.ok(
    !configurationReadiness({ ...config(), PRODUCT_HOST: "0.0.0.0" }).ok,
  );
});

test("preflight permits a missing contact only for a valid subject-bound owner test", () => {
  const env = { ...config(), PRODUCT_PRIVACY_CONTACT: "" };
  assert.ok(configurationReadiness(env).blockers.includes("PRODUCT_PRIVACY_CONTACT"));
  env.PRODUCT_RELEASE_AUDIENCE = "owner_test";
  assert.ok(configurationReadiness(env).blockers.includes("RELEASE_CONFIGURATION"));
  env.PRODUCT_OWNER_AUTH_SUBJECT = "11111111-1111-4111-8111-111111111111";
  assert.equal(configurationReadiness(env).ok, true);
  env.PRODUCT_ACCOUNT_DELETION_ENABLED = "false";
  assert.ok(configurationReadiness(env).blockers.includes("ACCOUNT_DELETION_REQUIRED"));
});
