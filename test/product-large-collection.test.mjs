import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";
import { listNotes } from "../src/product/notes.mjs";
import { listCards } from "../src/product/cards.mjs";
test(
  "large collection pages stay bounded and do not add one media query per note",
  { skip: !isolationConfigured },
  async (t) => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b, "bench-foreign");
      const inserted = (
        await f.admin.query(
          "INSERT INTO product.notes(user_id,deck_id,word,meaning_en) SELECT $1,$2,'bench-'||n,'Synthetic benchmark entry' FROM generate_series(1,6000)n RETURNING id::text",
          [f.a.profile.id, a.deck.id],
        )
      ).rows;
      await f.admin.query(
        "INSERT INTO product.cards(user_id,note_id,template_ord,due) SELECT n.user_id,n.id,o,now() FROM product.notes n CROSS JOIN generate_series(0,2)o WHERE n.user_id=$1 AND n.id=ANY($2::bigint[])",
        [f.a.profile.id, inserted.map((n) => n.id)],
      );
      const ownAsset = randomUUID(),
        foreignAsset = randomUUID();
      for (const [who, id, note] of [
        [f.a, ownAsset, inserted[0].id],
        [f.b, foreignAsset, b.note.id],
      ]) {
        await f.admin.query(
          "INSERT INTO product.media_assets(id,user_id,storage_key,legacy_path,byte_size,sha256,mime_type) VALUES($1,$2,$3,'sample.png',1,$4,'image/png')",
          [
            id,
            who.profile.id,
            `private/${who.profile.id}/sample.png`,
            "a".repeat(64),
          ],
        );
        await f.admin.query(
          "INSERT INTO product.note_media(user_id,note_id,asset_id,role) VALUES($1,$2,$3,'image')",
          [who.profile.id, note, id],
        );
      }
      const run = async (limit, cursor = null) =>
        withUserTransaction(
          f.api,
          f.a.context,
          async (c) => {
            let queries = 0;
            const counted = {
              query: (...args) => {
                queries++;
                return c.query(...args);
              },
            };
            const query = new URLSearchParams({
              limit: String(limit),
              q: "bench-",
            });
            if (cursor) query.set("cursor", cursor);
            const started = performance.now(),
              page = await listNotes(counted, f.a.context, { query });
            return {
              page,
              queries,
              duration_ms: Math.round(performance.now() - started),
            };
          },
          { readOnly: true },
        );
      const small = await run(1),
        first = await run(100),
        second = await run(100, first.page.next_cursor);
      assert.equal(first.page.items.length, 100);
      assert.equal(second.page.items.length, 100);
      assert.ok(
        first.queries <= small.queries + 1,
        `SQL queries grew from ${small.queries} to ${first.queries} for a larger page`,
      );
      assert.deepEqual(
        first.page.items[0].media.map((m) => m.id),
        [ownAsset],
      );
      assert.equal(JSON.stringify(first.page).includes(foreignAsset), false);
      assert.equal(JSON.stringify(first.page).includes("bench-foreign"), false);
      assert.equal(
        new Set([...first.page.items, ...second.page.items].map((n) => n.id))
          .size,
        200,
      );
      const cards = await withUserTransaction(
        f.api,
        f.a.context,
        (c) =>
          listCards(c, f.a.context, {
            query: new URLSearchParams({ limit: "100", q: "bench-6000" }),
          }),
        { readOnly: true },
      );
      assert.equal(cards.items.length, 3);
      assert.ok(cards.items.every((c) => c.word === "bench-6000"));
      t.diagnostic(
        JSON.stringify({
          synthetic_notes: 6000,
          synthetic_cards: 18000,
          page_size: 100,
          page_sql_queries: first.queries,
          first_page_ms: first.duration_ms,
          second_page_ms: second.duration_ms,
          physical_android_measured: false,
        }),
      );
    } finally {
      await f.close();
    }
  },
);
