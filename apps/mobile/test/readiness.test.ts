import test from "node:test";
import assert from "node:assert/strict";
import { checkReadiness, isReadiness, collectionAccessible, type RolloutPhase } from "../src/api/readiness";
const ready = { ok: true, api_major: 1, schema_version: 29, min_client_api: 1, max_client_api: 1, write_mode: "bootstrap" };
const config = { environment: "development" as const, apiBaseUrl: "http://127.0.0.1:8766/api/v1" };
test("readiness reads the public mode without credentials and rejects incompatible responses", async () => {
  const seen: string[] = [];
  const mode = await checkReadiness(config, undefined, async (url, options) => {
    seen.push(String(url));
    assert.equal((options?.headers as Record<string,string>).Authorization, undefined);
    assert.equal(options?.redirect, "error");
    return Response.json(ready);
  });
  assert.equal(mode, "bootstrap");
  assert.deepEqual(seen, [config.apiBaseUrl + "/ready"]);
  for (const change of [{ write_mode: "unknown" }, { api_major: 2 }, { ok: false }, { min_client_api: 2 }, { max_client_api: 0 }, { schema_version: 0 }]) {
    assert.equal(isReadiness({ ...ready, ...change }), false);
    await assert.rejects(checkReadiness(config, undefined, async () => Response.json({ ...ready, ...change })), { kind: "invalid-response" });
  }
});
test("new accounts cannot access empty collections during preparation or an unknown connection state", () => {
  assert.equal(isReadiness({...ready,write_mode:'owner'}),true);
  assert.equal(collectionAccessible('signed-in','owner',true),true);
  assert.equal(collectionAccessible('offline','owner',false),false);
  for (const phase of ["idle", "checking", "bootstrap", "frozen", "failed"] as RolloutPhase[]) {
    assert.equal(collectionAccessible("signed-in", phase, false), false);
    assert.equal(collectionAccessible("signed-in", phase, true), false);
  }
  assert.equal(collectionAccessible("signed-in", "normal", false), true);
  assert.equal(collectionAccessible("signed-out", "normal", true), false);
});
test("existing offline collections remain readable while an unprepared account cannot bypass setup", () => {
  assert.equal(collectionAccessible("offline", "failed", true), true);
  assert.equal(collectionAccessible("offline", "normal", true), true);
  assert.equal(collectionAccessible("offline", "idle", false), false);
  assert.equal(collectionAccessible("offline", "bootstrap", true), false);
  assert.equal(collectionAccessible("offline", "frozen", true), false);
});
