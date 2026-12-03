import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { registrationConfig, createRegistrationHandler } from "../src/product/auth/registration-server.mjs";

const owner = "owner@example.test", subject = "11111111-1111-4111-8111-111111111111";
async function fixture(t, fetcher) {
  const root = await mkdtemp(join(tmpdir(), "ml-registration-"));
  let handler;
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const config = registrationConfig({ SUPABASE_URL: "https://auth.example.test",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic", REGISTRATION_PUBLIC_ORIGIN: origin,
    REGISTRATION_OWNER_EMAIL: owner, REGISTRATION_STATE_ROOT: root }, { allowLocalHttp: true });
  handler = createRegistrationHandler({ config, fetcher });
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); });
  const post = (path, body, headers = {}) => fetch(origin + "/auth/api/" + path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { origin, config, root, post };
}

test("closed registration assets disclose neither configured owner nor keys and reject cross-origin POSTs", async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; throw Error("should not call"); });
  for (const path of ["/auth/register", "/auth/confirmed", "/auth/register.js", "/auth/style.css"]) {
    const r = await fetch(f.origin + path);
    assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store");
    assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.doesNotMatch(await r.text(), /owner@example\.test|sb_publishable_synthetic/);
  }
  assert.equal((await f.post("signup", { email: owner, password: "test-password" }, { Origin: "https://attacker.example.test" })).status, 403);
  assert.equal(calls, 0);
});

test("signup uses the pinned callback, sends only the allowed email, and hides provider data", async t => {
  const calls = [];
  const f = await fixture(t, async (url, options) => { calls.push({ url, options }); return Response.json({ id: subject, email: owner }); });
  const other = await f.post("signup", { email: "other@example.test", password: "test-password" });
  assert.equal(other.status, 202); assert.equal(calls.length, 0);
  const ours = await f.post("signup", { email: " OWNER@example.test ", password: "test-password" });
  assert.equal(ours.status, 202); assert.deepEqual(await ours.json(), await other.json());
  const request = new URL(calls[0].url);
  assert.equal(request.origin, "https://auth.example.test");
  assert.equal(request.pathname, "/auth/v1/signup");
  assert.equal(request.searchParams.get("redirect_to"), f.origin + "/auth/confirmed");
  assert.equal(calls[0].options.redirect, "error");
  assert.deepEqual(JSON.parse(calls[0].options.body), { email: owner, password: "test-password" });
  assert.equal((await f.post("signup", { email: owner, password: "test-password", redirect_to: "https://attacker.test" })).status, 400);
  assert.equal((await f.post("resend", { email: owner })).status, 202);
  assert.equal(new URL(calls[1].url).pathname, "/auth/v1/resend");
  assert.deepEqual(JSON.parse(calls[1].options.body), { email: owner, type: "signup" });
});

test("provider failures and disabled confirmation never leak passwords or become confirmation proof", async t => {
  let result = "throw";
  const secret = "synthetic-private-password";
  const f = await fixture(t, async () => {
    if (result === "throw") throw Error(secret);
    return Response.json({ access_token: "synthetic-private-token" });
  });
  const r = await f.post("signup", { email: owner, password: secret });
  assert.equal(r.status, 503); assert.doesNotMatch(await r.text(), /synthetic-private/);
  result = "auto-confirm";
  const bad = await f.post("signup", { email: owner, password: secret });
  assert.equal(bad.status, 503);
  assert.deepEqual(await bad.json(), { error: "CONFIRMATION_MUST_BE_ENABLED" });
  await assert.rejects(readFile(join(f.root, "confirmed-owner.json")), { code: "ENOENT" });
});

test("only provider-verified, confirmed owner identity is recorded atomically without tokens", async t => {
  let current = { id: subject, email: owner, email_confirmed_at: null };
  let logouts = 0;
  const f = await fixture(t, async (url, options) => {
    assert.match(options.headers.Authorization, /^Bearer synthetic-token-/);
    if (url.includes("/logout")) { logouts++; return new Response(null, { status: 204 }); }
    assert.equal(new URL(url).pathname, "/auth/v1/user");
    return Response.json(current);
  });
  const body = { accessToken: "synthetic-token-that-is-private" };
  assert.equal((await f.post("confirm", body)).status, 403);
  current.email_confirmed_at = "2026-11-07T13:00:00Z"; current.email = "other@example.test";
  assert.equal((await f.post("confirm", body)).status, 403);
  current.email = owner;
  assert.equal((await f.post("confirm", body)).status, 200);
  const path = join(f.root, "confirmed-owner.json"), before = await readFile(path, "utf8");
  assert.equal(JSON.parse(before).subject, subject);
  assert.doesNotMatch(before, /synthetic-token|password/);
  assert.equal(before.includes(owner), false);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await f.post("confirm", body)).status, 200);
  assert.equal(await readFile(path, "utf8"), before);
  current.id = "22222222-2222-4222-8222-222222222222";
  assert.equal((await f.post("confirm", body)).status, 409);
  assert.equal(await readFile(path, "utf8"), before);
  assert.equal(logouts, 2);
});

test("repeated signup is bounded before calling the provider, while static pages remain available", async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return Response.json({}); });
  for (let i = 0; i < 8; i++) assert.equal((await f.post("signup", { email: owner, password: "test-password" })).status, 202);
  assert.equal((await f.post("signup", { email: owner, password: "test-password" })).status, 429);
  assert.equal(calls, 8);
  assert.equal((await fetch(f.origin + "/auth/register")).status, 200);
});
