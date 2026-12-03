import test from "node:test";
import assert from "node:assert/strict";
import { deletionFixture } from "./helpers/product-deletion-fixture.mjs";
import { purgeCollection } from "../src/product/privacy/purge.mjs";
test(
  "collection purge requires accepted deletion, is repeatable and leaves other owners intact",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      await assert.rejects(purgeCollection(f.worker, f.a.profile.id), {
        code: "FORBIDDEN",
      });
      await f.request();
      assert.equal(
        (await purgeCollection(f.worker, f.a.profile.id)).already_done,
        false,
      );
      assert.equal(
        (await purgeCollection(f.worker, f.a.profile.id)).already_done,
        true,
      );
      for (const table of ["decks", "notes", "cards", "templates"]) {
        const rows = (
          await f.admin.query(
            `SELECT user_id,count(*)::int n FROM product.${table} WHERE user_id=ANY($1::uuid[]) GROUP BY user_id`,
            [[f.a.profile.id, f.b.profile.id]],
          )
        ).rows;
        assert.ok(rows.every((r) => r.user_id === f.b.profile.id));
        assert.ok(rows.length);
      }
      await assert.rejects(purgeCollection(f.worker, f.b.profile.id), {
        code: "FORBIDDEN",
      });
    } finally {
      await f.close();
    }
  },
);
test(
  "account deletion removes durable statistics and review receipts without touching another history",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      const { submitReview } = await import("../src/product/reviews.mjs"),
        { withUserTransaction } =
          await import("../src/product/user-transaction.mjs"),
        { randomUUID } = await import("node:crypto"),
        { purgeHistory } = await import("../src/product/privacy/purge.mjs");
      for (const name of ["a", "b"]) {
        const who = f[name],
          card = f.collections[name].cards[0];
        await withUserTransaction(f.api, who.context, (c) =>
          submitReview(c, who.context, {
            body: {
              review_id: randomUUID(),
              card_id: String(card.id),
              expected_version: 1,
              expected_note_version: 1,
              rating: 3,
            },
            now: new Date(),
          }),
        );
      }
      await f.request();
      await purgeCollection(f.worker, f.a.profile.id);
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.statistics_events WHERE user_id=$1",
            [f.a.profile.id],
          )
        ).rows[0].n,
        1,
      );
      await purgeHistory(f.worker, f.a.profile.id);
      assert.equal(
        (await purgeHistory(f.worker, f.a.profile.id)).already_done,
        true,
      );
      for (const table of ["statistics_events", "review_receipts"]) {
        assert.equal(
          (
            await f.admin.query(
              `SELECT count(*)::int n FROM product.${table} WHERE user_id=$1`,
              [f.a.profile.id],
            )
          ).rows[0].n,
          0,
        );
        assert.equal(
          (
            await f.admin.query(
              `SELECT count(*)::int n FROM product.${table} WHERE user_id=$1`,
              [f.b.profile.id],
            )
          ).rows[0].n,
          1,
        );
      }
    } finally {
      await f.close();
    }
  },
);
