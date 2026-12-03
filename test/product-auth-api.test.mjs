import test from "node:test";
import assert from "node:assert/strict";
import {
  handleProductAuthApi,
  isNativeProductRequest,
} from "../src/product/auth/api.mjs";

function response() {
  return {
    headersSent: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
      this.headersSent = true;
    },
    end(text) {
      this.text = text;
    },
    json() {
      return JSON.parse(this.text);
    },
  };
}

test("originless native API paths reach their own bearer checks; browser Origins still require allowlisting", () => {
  assert.equal(
    isNativeProductRequest(
      { method: "GET", headers: {} },
      new URL("http://local/api/v1/health"),
    ),
    true,
  );
  assert.equal(
    isNativeProductRequest(
      { method: "GET", headers: {} },
      new URL("http://local/api/v1/me"),
    ),
    true,
  );
  assert.equal(
    isNativeProductRequest(
      {
        method: "GET",
        headers: {
          origin: "https://untrusted.example",
          authorization: `Bearer ${"a".repeat(32)}`,
        },
      },
      new URL("http://local/api/v1/me"),
    ),
    false,
  );
  assert.equal(
    isNativeProductRequest(
      { method: "GET", headers: {} },
      new URL("http://local/api/legacy"),
    ),
    false,
  );
});

test("session bootstrap reads only the Authorization bearer token and returns the provisioned profile", async () => {
  const res = response();
  const service = {
    async establishSession(token) {
      assert.equal(token, "signed-access-token_1234567890");
      return { id: "user-1", display_name: "Ученик" };
    },
    async getProfile() {
      assert.fail("profile read was not expected");
    },
  };
  assert.equal(
    await handleProductAuthApi(
      {
        method: "POST",
        headers: {
          authorization: "Bearer signed-access-token_1234567890",
          "content-length": "0",
        },
        resume() {},
      },
      res,
      new URL("http://local/api/v1/auth/session"),
      service,
    ),
    true,
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.deepEqual(res.json(), { id: "user-1", display_name: "Ученик" });
});

test("logout API revokes the verified current session without accepting a request body", async () => {
  const res = response();
  const token = "signed-access-token_1234567890";
  const service = {
    async revokeSession(value) {
      assert.equal(value, token);
      return true;
    },
    async establishSession() {
      assert.fail("bootstrap was not expected");
    },
    async getProfile() {
      assert.fail("profile read was not expected");
    },
  };
  assert.equal(
    await handleProductAuthApi(
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-length": "0" },
        resume() {},
      },
      res,
      new URL("http://local/api/v1/auth/logout"),
      service,
    ),
    true,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), { status: "signed_out" });
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("logout rejects caller-supplied body and does not expose token details", async () => {
  let revoked = false;
  const res = response();
  await handleProductAuthApi(
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${"s".repeat(32)}`,
        "content-length": "2",
      },
      resume() {},
    },
    res,
    new URL("http://local/api/v1/auth/logout"),
    {
      revokeSession: async () => {
        revoked = true;
      },
    },
  );
  assert.equal(res.status, 400);
  assert.equal(revoked, false);
  assert.equal(res.text.includes("s".repeat(32)), false);
});

test("native API health is public and returns the versioned response shape", async () => {
  const res = response();
  assert.equal(
    await handleProductAuthApi(
      { method: "GET", headers: {} },
      res,
      new URL("http://local/api/v1/health"),
      null,
    ),
    true,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), { status: "ok", api_version: "v1" });
});

test("unconfigured provider and invalid bearer return generic failures without token details", async () => {
  const unconfigured = response();
  await handleProductAuthApi(
    { method: "POST", headers: {}, resume() {} },
    unconfigured,
    new URL("http://local/api/v1/auth/session"),
    null,
  );
  assert.equal(unconfigured.status, 503);
  const unauthorized = response();
  const secret = "signed-access-token_1234567890";
  await handleProductAuthApi(
    { method: "POST", headers: { authorization: `Bearer ${secret}` } },
    unauthorized,
    new URL("http://local/api/v1/auth/session"),
    {
      establishSession: async () => {
        throw Object.assign(new Error(secret), { code: "INVALID_AUTH_TOKEN" });
      },
    },
  );
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.text.includes(secret), false);
  assert.equal(unauthorized.json().error.code, "UNAUTHENTICATED");
  assert.equal(unauthorized.json().error.message, "Войдите заново.");
});

test("bootstrap rejects client-supplied account data and unrelated paths", async () => {
  let called = false;
  const service = {
    establishSession: async () => {
      called = true;
      return {};
    },
  };
  const body = response();
  await handleProductAuthApi(
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${"a".repeat(32)}`,
        "content-length": "12",
      },
      resume() {},
    },
    body,
    new URL("http://local/api/v1/auth/session"),
    service,
  );
  assert.equal(body.status, 400);
  assert.equal(called, false);
  const missing = response();
  assert.equal(
    await handleProductAuthApi(
      { method: "DELETE", headers: {} },
      missing,
      new URL("http://local/api/v1/auth/session"),
      service,
    ),
    false,
  );
});
