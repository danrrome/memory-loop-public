import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { clientFixture } from "./helpers/product-client-fixture.mjs";
import { randomUUID } from "node:crypto";
test(
  "web login uses an opaque HttpOnly cookie, enforces CSRF and revokes immediately",
  { skip: !isolationConfigured },
  async () => {
    const h = await clientFixture();
    try {
      const a = await seedCollection(h.f, h.f.a),
        b = await seedCollection(h.f, h.f.b),
        session = await h.login();
      assert.equal(session.profile.id, h.f.a.context.userId);
      assert.match(session.cookieHeader, /HttpOnly; SameSite=Strict/);
      assert.equal(session.token, undefined);
      assert.equal((await h.request("/me")).status, 401);
      assert.equal(
        (await h.request("/me", { cookie: session.cookie })).status,
        200,
      );
      assert.equal(
        (
          await h.request("/decks", {
            method: "POST",
            cookie: session.cookie,
            csrf: "é".repeat(43),
            body: { path: "wrong csrf", daily_new_limit: 10 },
            headers: { "Idempotency-Key": randomUUID() },
          })
        ).status,
        403,
      );
      const body = { path: "Private child", daily_new_limit: 10 },
        headers = { "Idempotency-Key": randomUUID() };
      assert.equal(
        (
          await h.request("/decks", {
            method: "POST",
            body,
            cookie: session.cookie,
            headers,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await h.request("/decks", {
            method: "POST",
            body,
            cookie: session.cookie,
            csrf: session.csrf,
            headers: { ...headers, Origin: "https://attacker.test" },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await h.request("/decks", {
            method: "POST",
            body,
            cookie: session.cookie,
            csrf: session.csrf,
            headers,
          })
        ).status,
        201,
      );
      assert.equal(
        (await h.request("/decks/" + b.deck.id, { cookie: session.cookie }))
          .status,
        404,
      );
      const rows = (
        await h.f.admin.query(
          "SELECT * FROM product.client_sessions WHERE user_id=$1",
          [session.profile.id],
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.equal(JSON.stringify(rows).includes("synthetic-password"), false);
      assert.equal(JSON.stringify(rows).includes("synthetic-refresh"), false);
      assert.equal(
        JSON.stringify(rows).includes(session.cookie.split("=")[1]),
        false,
      );
      assert.equal(
        (await h.f.api.query("SELECT * FROM product.client_sessions")).rowCount,
        0,
      );
      assert.equal(
        (
          await h.request("/auth/web/session", {
            method: "DELETE",
            cookie: session.cookie,
            csrf: session.csrf,
          })
        ).status,
        200,
      );
      assert.equal(
        (await h.request("/me", { cookie: session.cookie })).status,
        401,
      );
      assert.equal(
        (
          await h.f.admin.query(
            "SELECT vault FROM product.client_sessions WHERE id=$1",
            [rows[0].id],
          )
        ).rows[0].vault,
        null,
      );
      assert.equal((await h.request("/decks")).status, 401);
      assert.equal((await fetch(h.origin + "/api/decks")).status, 404);
      assert.equal((await fetch(h.origin + "/media/private.png")).status, 404);
    } finally {
      await h.close();
    }
  },
);
test(
  "concurrent refresh rotates once; extension capabilities cannot read study data or impersonate native tokens",
  { skip: !isolationConfigured },
  async () => {
    const h = await clientFixture();
    try {
      const session = await h.login("extension");
      assert.match(session.token, /^mlc_/);
      assert.equal(session.csrf, undefined);
      assert.equal(session.cookie, undefined);
      await h.f.admin.query(
        "UPDATE product.client_sessions SET provider_expires_at=now() WHERE user_id=$1",
        [session.profile.id],
      );
      const replies = await Promise.all(
        Array.from({ length: 10 }, () =>
          h.request("/me", { bearer: session.token }),
        ),
      );
      assert.deepEqual(
        replies.map((r) => r.status),
        Array(10).fill(200),
      );
      assert.equal(h.calls.refresh, 1);
      assert.equal(
        (
          await h.request("/media", {
            method: "POST",
            bearer: session.token,
            binary: Buffer.from([80, 75, 3, 4]),
            headers: {
              "Content-Type": "application/zip",
              "Idempotency-Key": randomUUID(),
            },
          })
        ).status,
        403,
      );
      for (const path of ["/notes", "/cards", "/statistics", "/jobs"])
        assert.equal(
          (await h.request(path, { bearer: session.token })).status,
          403,
        );
      assert.equal(
        (
          await h.request("/auth/session", {
            method: "POST",
            bearer: session.token,
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await h.request("/auth/extension/session", {
            method: "DELETE",
            bearer: session.token,
          })
        ).status,
        200,
      );
      assert.equal(
        (await h.request("/me", { bearer: session.token })).status,
        401,
      );
      const second = await h.login("web", "b");
      assert.equal(second.profile.id, h.f.b.context.userId);
      await h.f.admin.query(
        "UPDATE product.client_sessions SET vault='corrupted' WHERE user_id=$1",
        [second.profile.id],
      );
      assert.equal(
        (await h.request("/me", { cookie: second.cookie })).status,
        401,
      );
    } finally {
      await h.close();
    }
  },
);
