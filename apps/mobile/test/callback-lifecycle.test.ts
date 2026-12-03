import test from "node:test";
import assert from "node:assert/strict";
import {
  CallbackAttempts,
  confirmationCodeFromParams,
} from "../src/auth/confirmation";
test("effect cleanup and reattachment observes one in-flight single-use confirmation", async () => {
  const attempts = new CallbackAttempts<string>();
  let finish!: (v: string) => void,
    calls = 0,
    firstActive = true,
    secondActive = true;
  const observed: string[] = [];
  const work = async () => {
    calls++;
    return new Promise<string>((r) => {
      finish = r;
    });
  };
  const first = attempts.run("one-time-code", "confirmation", work);
  void first.then((value) => {
    if (firstActive) observed.push("first:" + value);
  });
  firstActive = false;
  const reattached = attempts.run("one-time-code", "confirmation", work);
  const completion = reattached.then((value) => {
    if (secondActive) observed.push("second:" + value);
  });
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(first, reattached);
  finish("confirmed");
  await completion;
  assert.deepEqual(observed, ["second:confirmed"]);
  assert.equal(
    await attempts.run("next-code", "recovery", async () => "reset"),
    "reset",
  );
});
test("ambiguous or token-bearing callbacks fail before any provider exchange", () => {
  for (const params of [
    { code: ["first", "second"] },
    { code: "with whitespace" },
    { code: "ok", access_token: "" },
    { code: "ok", error: "" },
  ])
    assert.throws(() => confirmationCodeFromParams(params), {
      code: "INVALID_LINK",
    });
});
