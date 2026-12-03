import test from "node:test";
import assert from "node:assert/strict";
import {
  deploymentEnvironments,
  environmentLayout,
} from "../src/product/operations/environments.mjs";
test("deployment environments isolate databases, services, files and signing configuration", () => {
  const [s, p] = deploymentEnvironments({
    version: 1,
    staging: { hostname: "preview.example.test" },
    production: { hostname: "app.example.test" },
  });
  for (const key of [
    "hostname",
    "root",
    "state",
    "mediaRoot",
    "ledgerRoot",
    "backupRoot",
    "database",
    "apiRole",
    "workerRole",
    "port",
  ])
    assert.notEqual(s[key], p[key]);
  assert.ok(!p.ledgerRoot.startsWith(p.mediaRoot + "/"));
  assert.ok(!p.ledgerRoot.startsWith(p.backupRoot + "/"));
  for (const host of [
    "https://example.test",
    "app.test;id",
    "../secrets",
    "app.test/",
    "localhost",
  ])
    assert.throws(() => environmentLayout("production", host));
  assert.throws(() => environmentLayout("personal", "app.example.test"));
  assert.throws(() =>
    deploymentEnvironments({
      version: 1,
      staging: { hostname: "app.example.test" },
      production: { hostname: "app.example.test" },
    }),
  );
});
