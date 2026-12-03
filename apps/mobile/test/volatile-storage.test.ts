import test from "node:test";
import assert from "node:assert/strict";
import { createVolatileStorage } from "../src/auth/volatile-storage";
test("web preview storage stays in memory and clearing removes the session", async () => {
  const a = createVolatileStorage(),
    b = createVolatileStorage();
  await a.setItem("session", "test-value");
  assert.equal(await a.getItem("session"), "test-value");
  assert.equal(await b.getItem("session"), null);
  await a.removeItem("session");
  assert.equal(await a.getItem("session"), null);
});
