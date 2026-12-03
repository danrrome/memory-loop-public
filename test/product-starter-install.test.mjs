import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";
import {
  installPack,
  starterCatalog,
} from "../src/product/starter/install.mjs";
import { samplePack } from "./helpers/product-starter-pack.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
const install = (f, who, pack) =>
  withUserTransaction(f.api, who.context, (c) =>
    installPack(c, who.context, pack, { now: new Date() }),
  );
test(
  "pack install is atomic, deduplicated across concurrent keys and private for each owner",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const p = samplePack();
      const [a, repeat, b] = await Promise.all([
        install(f, f.a, p),
        install(f, f.a, p),
        install(f, f.b, p),
      ]);
      assert.equal(a.added + repeat.added, 1);
      assert.equal(b.added, 1);
      assert.notEqual(a.deck_id, b.deck_id);
      const cards = (
        await f.admin.query(
          "SELECT state,reps,lapses FROM product.cards WHERE user_id=$1",
          [f.a.context.userId],
        )
      ).rows;
      assert.equal(cards.length, 4);
      assert.ok(
        cards.every((c) => c.state === 0 && c.reps === 0 && c.lapses === 0),
      );
      assert.equal(
        (
          await apiRequest(f, "GET", `/api/v1/decks/${a.deck_id}`, {
            token: "b",
          })
        ).status,
        404,
      );
      await withUserTransaction(f.api, f.b.context, async (c) =>
        assert.equal(
          (
            await c.query(
              "SELECT * FROM product.starter_items WHERE user_id=$1",
              [f.a.context.userId],
            )
          ).rowCount,
          0,
        ),
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/starter-packs/kaishi/install", {
            body: { version: "1.0.0", sha256: "a".repeat(64) },
          })
        ).status,
        404,
      );
      const bad = samplePack();
      bad.id = "broken-pack";
      bad.items.push({
        id: "extra-word",
        fields: { ...p.items[0].fields, word: "test" },
      });
      await assert.rejects(() =>
        withUserTransaction(f.api, f.a.context, async (c) => {
          await installPack(c, f.a.context, bad, { now: new Date() });
          throw Error("abort");
        }),
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT * FROM product.starter_installations WHERE user_id=$1 AND pack_id='broken-pack'",
            [f.a.context.userId],
          )
        ).rowCount,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "updates preserve edited text and schedule, moved notes and deletion tombstones",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const p = samplePack();
      await install(f, f.a, p);
      const n = (
        await f.admin.query("SELECT * FROM product.notes WHERE user_id=$1", [
          f.a.context.userId,
        ])
      ).rows[0];
      await f.admin.query(
        "UPDATE product.notes SET meaning_ru='Моя правка',version=version+1 WHERE id=$1",
        [n.id],
      );
      await f.admin.query(
        "UPDATE product.cards SET reps=7,state=2,due='2030-01-01' WHERE user_id=$1",
        [f.a.context.userId],
      );
      const movedDeck = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "My edited words", daily_new_limit: 3 },
        })
      ).json();
      const moved = await apiRequest(f, "PATCH", `/api/v1/notes/${n.id}`, {
        body: { expected_version: 2, deck_id: movedDeck.id },
      });
      assert.equal(moved.status, 200);
      const next = structuredClone(p);
      next.version = "1.1.0";
      next.items[0].fields.meaning_ru = "Другой текст";
      next.items.push({
        id: "new-word",
        fields: { ...p.items[0].fields, word: "drawer" },
      });
      const result = await install(f, f.a, next);
      assert.equal(result.added, 1);
      assert.equal(result.preserved, 1);
      assert.equal(
        String(
          (
            await f.admin.query(
              "SELECT deck_id FROM product.notes WHERE id=$1",
              [n.id],
            )
          ).rows[0].deck_id,
        ),
        movedDeck.id,
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT meaning_ru FROM product.notes WHERE id=$1",
            [n.id],
          )
        ).rows[0].meaning_ru,
        "Моя правка",
      );
      assert.ok(
        (
          await f.admin.query(
            "SELECT reps,due FROM product.cards WHERE note_id=$1",
            [n.id],
          )
        ).rows.every(
          (c) => c.reps === 7 && new Date(c.due).getUTCFullYear() === 2030,
        ),
      );
      await f.admin.query("DELETE FROM product.notes WHERE id=$1", [n.id]);
      const latest = structuredClone(next);
      latest.version = "1.2.0";
      assert.equal((await install(f, f.a, latest)).added, 0);
      assert.equal(
        (
          await f.admin.query("SELECT * FROM product.notes WHERE user_id=$1", [
            f.a.context.userId,
          ])
        ).rowCount,
        1,
      );
      const changed = structuredClone(latest);
      changed.items[0].fields.word = "silently-changed";
      await assert.rejects(
        () => install(f, f.a, changed),
        (e) => e.code === "CONFLICT",
      );
      assert.equal(
        (
          await withUserTransaction(f.api, f.a.context, (c) =>
            starterCatalog(c, f.a.context),
          )
        ).installed.length,
        3,
      );
    } finally {
      await f.close();
    }
  },
);
import { deletionFixture } from "./helpers/product-deletion-fixture.mjs";
import { purgeCollection } from "../src/product/privacy/purge.mjs";
test(
  "account purge removes pack receipts and tombstones only for the deleted owner",
  { skip: !isolationConfigured },
  async () => {
    const f = await deletionFixture();
    try {
      await install(f, f.a, samplePack());
      await install(f, f.b, samplePack());
      await f.request();
      await purgeCollection(f.worker, f.a.context.userId);
      for (const table of ["starter_installations", "starter_items"]) {
        assert.equal(
          (
            await f.admin.query(
              `SELECT * FROM product.${table} WHERE user_id=$1`,
              [f.a.context.userId],
            )
          ).rowCount,
          0,
        );
        assert.equal(
          (
            await f.admin.query(
              `SELECT * FROM product.${table} WHERE user_id=$1`,
              [f.b.context.userId],
            )
          ).rowCount,
          1,
        );
      }
    } finally {
      await f.close();
    }
  },
);
