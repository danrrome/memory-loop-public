import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "pagination stays in its search scope and note details expose only owned cards without changing schedules",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.context.userId],
        )
      ).rows;
      const first = (
          await apiRequest(f, "GET", "/api/v1/cards?limit=1")
        ).json(),
        second = (
          await apiRequest(
            f,
            "GET",
            "/api/v1/cards?limit=1&cursor=" +
              encodeURIComponent(first.next_cursor),
          )
        ).json();
      assert.notEqual(first.items[0].id, second.items[0].id);
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            "/api/v1/cards?limit=1&q=changed&cursor=" +
              encodeURIComponent(first.next_cursor),
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            "/api/v1/cards?limit=1&cursor=" +
              encodeURIComponent(first.next_cursor),
            { token: "b" },
          )
        ).status,
        400,
      );
      await f.admin.query(
        "UPDATE product.notes SET sentence='<b>Safe</b><script>secretCode()</script>' WHERE id=$1",
        [a.note.id],
      );
      const detail = await apiRequest(f, "GET", "/api/v1/notes/" + a.note.id);
      assert.equal(detail.json().display_fields.sentence, "Safe");
      assert.match(detail.json().fields.sentence, /<b>/);
      const related = await apiRequest(
        f,
        "GET",
        `/api/v1/notes/${a.note.id}/cards`,
      );
      assert.equal(related.status, 200);
      assert.deepEqual(
        related.json().items.map((c) => c.id),
        a.cards.map((c) => String(c.id)),
      );
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/notes/${b.note.id}/cards`)).status,
        404,
      );
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [f.a.context.userId],
          )
        ).rows,
        before,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "card and note search cover meanings, usage and imported fields while retaining owner and deck scope",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "primary"),
        child = await seedCollection(f, f.a, "child"),
        b = await seedCollection(f, f.b, "private-foreign");
      await f.admin.query(
        "UPDATE product.decks SET name='Root',path='Root' WHERE id=$1",
        [a.deck.id],
      );
      await f.admin.query(
        "UPDATE product.decks SET name='Child',path='Root::Child',parent_id=$2 WHERE id=$1",
        [child.deck.id, a.deck.id],
      );
      await f.admin.query(
        "UPDATE product.notes SET meaning_en='Specific meaning',meaning_ru='подсказка',extra='Usage 100%_literal',fields_json=$2 WHERE id=$1",
        [child.note.id, JSON.stringify({ HintEN: "Imported clue" })],
      );
      for (const q of [
        "specific MEANING",
        "подсказка",
        "Usage",
        "%_",
        "Imported clue",
      ]) {
        const query = new URLSearchParams({
          q,
          deck_id: a.deck.id,
          include_children: "true",
        });
        const cards = await apiRequest(f, "GET", "/api/v1/cards?" + query),
          notes = await apiRequest(f, "GET", "/api/v1/notes?" + query);
        assert.equal(cards.status, 200);
        assert.deepEqual(
          cards.json().items.map((c) => c.id),
          child.cards.map((c) => String(c.id)),
        );
        assert.deepEqual(
          notes.json().items.map((n) => n.id),
          [String(child.note.id)],
        );
        query.set("include_children", "false");
        assert.equal(
          (await apiRequest(f, "GET", "/api/v1/cards?" + query)).json().items
            .length,
          0,
        );
      }
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/cards?q=private-foreign")).json()
          .items.length,
        0,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/cards?deck_id=" + b.deck.id))
          .status,
        404,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            "/api/v1/cards?q=" + encodeURIComponent("' OR true --"),
          )
        ).json().items.length,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
