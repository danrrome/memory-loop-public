import test from "node:test";
import assert from "node:assert/strict";
import { retryRead } from "../src/api/read-retry";
test("safe reads stop after two retries and stop waiting on cancellation", async () => {
  let attempts = 0;
  await assert.rejects(
    retryRead(
      async () => {
        attempts++;
        throw Error("network");
      },
      new AbortController().signal,
      () => true,
      [1, 1],
    ),
  );
  assert.equal(attempts, 3);
  attempts = 0;
  const abort = new AbortController();
  const result = retryRead(
    async () => {
      attempts++;
      throw Error("network");
    },
    abort.signal,
    () => true,
    [10000],
  );
  await new Promise((r) => setImmediate(r));
  abort.abort();
  await assert.rejects(result);
  assert.equal(attempts, 1);
});
test("definitive errors are not retried and a recovered read returns once", async () => {
  let attempts = 0;
  assert.equal(
    await retryRead(
      async () => {
        if (++attempts === 1) throw Error();
        return "ok";
      },
      new AbortController().signal,
      () => true,
      [1],
    ),
    "ok",
  );
  assert.equal(attempts, 2);
  attempts = 0;
  await assert.rejects(
    retryRead(
      async () => {
        attempts++;
        throw Error("not found");
      },
      new AbortController().signal,
      () => false,
      [1, 1],
    ),
  );
  assert.equal(attempts, 1);
});
