import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
async function fault(f, table) {
  const name = `fail_${randomUUID().replaceAll("-", "_")}`;
  await f.admin.query(
    `CREATE FUNCTION product.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id='${f.a.context.userId}'::uuid THEN RAISE EXCEPTION 'private fault detail'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${name} BEFORE INSERT ON product.${table} FOR EACH ROW EXECUTE FUNCTION product.${name}()`,
  );
  return async () =>
    f.admin.query(
      `DROP TRIGGER ${name} ON product.${table}; DROP FUNCTION product.${name}()`,
    );
}
test(
  "late statistics failure rolls back schedule, review and receipt",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    let cleanup;
    try {
      const a = await seedCollection(f, f.a);
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.context.userId],
        )
      ).rows;
      cleanup = await fault(f, "statistics_events");
      const r = await apiRequest(f, "POST", "/api/v1/reviews", {
        body: {
          review_id: randomUUID(),
          card_id: String(a.cards[0].id),
          expected_version: 1,
          expected_note_version: 1,
          rating: 3,
        },
      });
      assert.equal(r.status, 500);
      assert.equal(r.data.includes(Buffer.from("private fault detail")), false);
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [f.a.context.userId],
          )
        ).rows,
        before,
      );
      for (const table of [
        "review_log",
        "statistics_events",
        "review_receipts",
      ])
        assert.equal(
          (
            await f.admin.query(
              `SELECT count(*)::int AS n FROM product.${table} WHERE user_id=$1`,
              [f.a.context.userId],
            )
          ).rows[0].n,
          0,
        );
    } finally {
      await cleanup?.();
      await f.close();
    }
  },
);
test(
  "failed upload metadata removes its created file and leaves no receipt",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    f.mediaRoot = await mkdtemp(join(tmpdir(), "memory-loop-failed-upload-"));
    let cleanup;
    try {
      cleanup = await fault(f, "media_assets");
      const bytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=",
        "base64",
      );
      const r = await apiRequest(f, "POST", "/api/v1/media", {
        binary: bytes,
        headers: { "content-type": "image/png" },
      });
      assert.equal(r.status, 500);
      assert.deepEqual(
        await readdir(join(f.mediaRoot, "private", f.a.context.userId)),
        [],
      );
      for (const table of ["media_assets", "mutation_receipts"])
        assert.equal(
          (
            await f.admin.query(
              `SELECT count(*)::int AS n FROM product.${table} WHERE user_id=$1`,
              [f.a.context.userId],
            )
          ).rows[0].n,
          0,
        );
    } finally {
      await cleanup?.();
      await rm(f.mediaRoot, { recursive: true, force: true });
      await f.close();
    }
  },
);
