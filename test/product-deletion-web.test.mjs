import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clientFixture } from "./helpers/product-client-fixture.mjs";
test(
  "public deletion page and cookie flow require CSRF and revoke web, extension and native access",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "ml-delete-web-")),
      h = await clientFixture({ privacy: { enabled: true, ledgerRoot: root } });
    try {
      const page = await fetch(h.origin + "/delete-account");
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Memory Loop/);
      assert.match(
        page.headers.get("content-security-policy"),
        /frame-ancestors 'none'/,
      );
      const a = await h.login(),
        b = await h.login("web", "b"),
        extension = await h.login("extension"),
        native = await h.token(h.f.a.identity);
      const body = { email: "a@example.test", password: "synthetic-password" };
      assert.equal(
        (
          await h.request("/account/deletion/verify", {
            method: "POST",
            cookie: a.cookie,
            body,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await h.request("/account/deletion/verify", {
            method: "POST",
            bearer: extension.token,
            body,
          })
        ).status,
        403,
      );
      const proofResponse = await h.request("/account/deletion/verify", {
        method: "POST",
        cookie: a.cookie,
        csrf: a.csrf,
        body,
      });
      assert.equal(proofResponse.status, 200);
      const proof = await proofResponse.json();
      const key = randomUUID(),
        remove = () =>
          h.request("/account/deletion", {
            method: "POST",
            cookie: a.cookie,
            csrf: a.csrf,
            headers: { "Idempotency-Key": key },
            body: { challenge: proof.challenge, confirmation: "DELETE" },
          });
      assert.equal((await remove()).status, 202);
      assert.equal((await remove()).status, 401);
      for (const options of [
        { cookie: a.cookie },
        { bearer: extension.token },
        { bearer: native },
      ])
        assert.equal((await h.request("/me", options)).status, 401);
      assert.equal((await h.request("/me", { cookie: b.cookie })).status, 200);
      assert.equal(
        (
          await h.f.admin.query(
            "SELECT count(*)::int n FROM product.account_deletions WHERE user_id=$1",
            [h.f.a.profile.id],
          )
        ).rows[0].n,
        1,
      );
    } finally {
      await h.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
