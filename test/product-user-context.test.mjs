import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createVerifiedUserContext,
  assertVerifiedUserContext,
  resolveRequestUser,
} from "../src/product/user-context.mjs";

test("request owner comes from the verified service, never client-supplied owner fields", async () => {
  const context = createVerifiedUserContext({
    userId: randomUUID(),
    subject: randomUUID(),
    sessionId: randomUUID(),
    issuer: "https://auth.example.test/auth/v1",
  });
  const request = {
    headers: { authorization: "Bearer signed-token", user_id: randomUUID() },
    body: { user_id: randomUUID() },
  };
  const result = await resolveRequestUser(request, {
    resolveUser: async (token) => {
      assert.equal(token, "signed-token");
      return context;
    },
  });
  assert.equal(result, context);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(JSON.stringify(result).includes("signed-token"), false);
  assert.throws(() => assertVerifiedUserContext({ ...context }), {
    code: "INVALID_AUTH_IDENTITY",
  });
});

test("unconfigured, missing and forged authentication contexts fail closed", async () => {
  await assert.rejects(resolveRequestUser({ headers: {} }, null), {
    code: "AUTH_NOT_CONFIGURED",
  });
  await assert.rejects(
    resolveRequestUser(
      { headers: {} },
      {
        resolveUser() {
          assert.fail();
        },
      },
    ),
    { code: "INVALID_AUTH_TOKEN" },
  );
  await assert.rejects(
    resolveRequestUser(
      { headers: { authorization: "Bearer token" } },
      { resolveUser: async () => ({ userId: randomUUID() }) },
    ),
    { code: "INVALID_AUTH_IDENTITY" },
  );
});
