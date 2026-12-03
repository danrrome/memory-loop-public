import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const appConfig = createRequire(import.meta.url)("../app.config.js");
test("build variants agree with public runtime config and production enforces HTTPS", () => {
  const keys = [
    "APP_EDITION",
    "APP_VARIANT",
    "EXPO_PUBLIC_APP_VARIANT",
    "EXPO_PUBLIC_API_URL",
    "EXPO_PUBLIC_SUPABASE_URL",
    "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "MEMORY_LOOP_EAS_PROJECT_ID",
  ];
  const old = keys.map((key) => process.env[key]);
  try {
    delete process.env.APP_EDITION;
    delete process.env.MEMORY_LOOP_EAS_PROJECT_ID;
    Object.assign(process.env, {
      EXPO_PUBLIC_API_URL: "https://api.example.test/api/v1",
      EXPO_PUBLIC_SUPABASE_URL: "https://auth.example.test",
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic-test",
    });
    for (const environment of ["development", "preview", "production"]) {
      process.env.APP_VARIANT = environment;
      process.env.EXPO_PUBLIC_APP_VARIANT = environment;
      const config = appConfig({ config: {} });
      assert.equal(config.extra.environment, environment);
      assert.equal(typeof config.extra.apiBaseUrl, "string");
    }
    process.env.EXPO_PUBLIC_APP_VARIANT = "preview";
    assert.throws(() => appConfig({ config: {} }), /must match/);
    process.env.EXPO_PUBLIC_APP_VARIANT = "production";
    process.env.EXPO_PUBLIC_API_URL = "http://127.0.0.1:8899/api/v1";
    assert.throws(() => appConfig({ config: {} }), /HTTPS/);
  } finally {
    keys.forEach((key, index) => {
      if (old[index] === undefined) delete process.env[key];
      else process.env[key] = old[index];
    });
  }
});

test("Personal has a distinct identity and drops all inherited server configuration", () => {
  const keys = ["APP_EDITION", "APP_VARIANT", "EXPO_PUBLIC_APP_VARIANT", "EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
  const saved = keys.map(k => process.env[k]);
  try {
    Object.assign(process.env, { APP_EDITION: "personal", APP_VARIANT: "production", EXPO_PUBLIC_APP_VARIANT: "production", EXPO_PUBLIC_API_URL: "https://server.example.test/api/v1", EXPO_PUBLIC_SUPABASE_URL: "https://auth.example.test", EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test-value" });
    const personal = appConfig({ config: {} });
    assert.equal(personal.android.package, "io.memoryloop.mobile.personal");
    assert.equal(personal.scheme, "memoryloop-personal");
    assert.equal(personal.extra.edition, "personal");
    assert.equal(personal.extra.apiBaseUrl, null);
    assert.equal(personal.extra.supabaseUrl, null);
    assert.equal(personal.extra.supabasePublishableKey, null);
    process.env.APP_EDITION = "service";
    const service = appConfig({ config: {} });
    assert.equal(service.android.package, "io.memoryloop.mobile");
    assert.equal(service.extra.apiBaseUrl, "https://server.example.test/api/v1");
    process.env.APP_EDITION = "unknown";
    assert.throws(() => appConfig({ config: {} }), /APP_EDITION/);
  } finally { keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; }); }
});
