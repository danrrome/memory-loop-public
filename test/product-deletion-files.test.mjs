import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { deletionFixture } from "./helpers/product-deletion-fixture.mjs";
import { processAccountDeletion } from "../src/product/privacy/processor.mjs";
import { acquireAccountFiles } from "../src/product/privacy/file-lock.mjs";
import { providerDeletion } from "../src/product/privacy/provider-delete.mjs";
test(
  "files drain before deletion, provider failure remains pending and retry finishes only that owner",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    let release;
    try {
      const a = f.a.profile.id,
        b = f.b.profile.id;
      for (const owner of [a,b])
        await f.admin.query("INSERT INTO product.legacy_auxiliary(user_id,source_table,records) VALUES($1,'typing_review_receipts','[{\"synthetic\":true}]')",[owner]);
      for (const owner of [a, b])
        for (const folder of ["private", "exports"]) {
          await mkdir(join(f.root, folder, owner), { recursive: true });
          await writeFile(
            join(f.root, folder, owner, "synthetic-file"),
            "synthetic",
          );
        }
      release = await acquireAccountFiles(f.worker, a);
      await f.request();
      let called = 0;
      const running = processAccountDeletion(f.worker, a, {
        mediaRoot: f.root,
        deleteProvider: async () => {
          called++;
          throw Error("offline");
        },
      });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(called, 0);
      await writeFile(join(f.root, "private", a, "late-file"), "late");
      await release();
      release = null;
      assert.equal((await running).status, "pending");
      assert.equal(called, 1);
      await assert.rejects(access(join(f.root, "private", a)));
      await access(join(f.root, "private", b));
      const result = await processAccountDeletion(f.worker, a, {
        mediaRoot: f.root,
        deleteProvider: async (user) => {
          called++;
          assert.equal(user.auth_subject, f.a.identity.subject);
        },
      });
      assert.equal(result.status, "completed");
      await processAccountDeletion(f.worker, a, {
        mediaRoot: f.root,
        deleteProvider: async () =>
          assert.fail("must not repeat completed provider deletion"),
      });
      for (const table of [
        "profiles",
        "user_settings",
        "notes",
        "decks",
        "cards",
        "jobs",
        "sessions",
        "client_sessions",
        "account_exports",
        "deletion_challenges",
        "media_assets",
        "legacy_auxiliary",
      ])
        assert.equal(
          (
            await f.admin.query(
              `SELECT count(*)::int n FROM product.${table} WHERE user_id=$1`,
              [a],
            )
          ).rows[0].n,
          0,
          table,
        );
      assert.equal(
        (
          await f.admin.query(
            "SELECT status,auth_subject FROM product.users WHERE id=$1",
            [a],
          )
        ).rows[0].status,
        "deleted",
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT auth_subject FROM product.users WHERE id=$1",
            [a],
          )
        ).rows[0].auth_subject,
        null,
      );
      await access(join(f.root, "exports", b));
      assert.equal((await f.admin.query('SELECT count(*)::int AS n FROM product.legacy_auxiliary WHERE user_id=$1',[b])).rows[0].n,1);
    } finally {
      await release?.();
      await f.close();
    }
  },
);
test("provider deletion is pinned to configured issuer, hard-deletes and treats absent users idempotently", async () => {
  let calls = 0;
  const remove = providerDeletion(
    {
      SUPABASE_URL: "https://auth.example.test",
      SUPABASE_SECRET_KEY: "sb_secret_" + "synthetic-secret-".repeat(4),
    },
    async (url, init) => {
      calls++;
      assert.match(url, /\/auth\/v1\/admin\/users\/[0-9a-f-]{36}$/);
      assert.equal(init.method, "DELETE");
      assert.equal(init.headers.Authorization, undefined);
      assert.ok(init.headers.apikey.startsWith("sb_secret_"));
      assert.deepEqual(JSON.parse(init.body), { should_soft_delete: false });
      assert.equal(init.redirect, "error");
      return new Response(null, { status: 404 });
    },
  );
  await assert.rejects(
    remove({
      auth_issuer: "https://other.example.test/auth/v1",
      auth_subject: randomUUID(),
    }),
    { code: "DELETE_PROVIDER_MISMATCH" },
  );
  assert.equal(calls, 0);
  await remove({
    auth_issuer: "https://auth.example.test/auth/v1",
    auth_subject: randomUUID(),
  });
  assert.equal(calls, 1);
});
test(
  "expired exports and abandoned export staging are collected while current exports survive",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      const { collectExportGarbage } =
          await import("../src/product/privacy/files.mjs"),
        { utimes } = await import("node:fs/promises");
      const old = randomUUID(),
        fresh = randomUUID();
      for (const [id, who, expired] of [
        [old, f.a, true],
        [fresh, f.b, false],
      ]) {
        const directory = join(f.root, "exports", who.profile.id);
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, id + ".zip"), "zip");
        await f.admin.query(
          "INSERT INTO product.jobs(id,user_id,kind,idempotency_key) VALUES($1,$2,'export',$1)",
          [id, who.profile.id],
        );
        await f.admin.query(
          "INSERT INTO product.account_exports(id,user_id,job_id,byte_size,sha256,expires_at) VALUES($1,$2,$1,3,$3,now()+$4*interval '1 hour')",
          [id, who.profile.id, "a".repeat(64), expired ? -1 : 24],
        );
      }
      const staging = join(f.root, "exports", f.a.profile.id, ".work-abc123");
      await mkdir(staging);
      await utimes(
        staging,
        new Date(Date.now() - 2 * 86400000),
        new Date(Date.now() - 2 * 86400000),
      );
      assert.equal(
        await collectExportGarbage(f.worker, { mediaRoot: f.root }),
        1,
      );
      await assert.rejects(
        access(join(f.root, "exports", f.a.profile.id, old + ".zip")),
      );
      await assert.rejects(access(staging));
      await access(join(f.root, "exports", f.b.profile.id, fresh + ".zip"));
    } finally {
      await f.close();
    }
  },
);
