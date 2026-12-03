import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "moving keeps all card schedules and moves deck history; deletion removes siblings but preserves collection answers",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        dest = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b),
        reviewId = randomUUID();
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/reviews", {
            body: {
              review_id: reviewId,
              card_id: String(a.cards[0].id),
              expected_version: 1,
              expected_note_version: 1,
              rating: 3,
            },
          })
        ).status,
        200,
      );
      const snapshot = async () =>
          (
            await f.admin.query(
              "SELECT * FROM product.cards WHERE user_id=ANY($1::uuid[]) ORDER BY id",
              [[f.a.context.userId, f.b.context.userId]],
            )
          ).rows,
        before = await snapshot();
      const stats = async (deck) =>
        (
          await apiRequest(
            f,
            "GET",
            "/api/v1/statistics?period=all" + (deck ? "&deck_id=" + deck : ""),
          )
        ).json().summary.answers;
      assert.equal(await stats(a.deck.id), 1);
      assert.equal(await stats(dest.deck.id), 0);
      assert.equal(
        (
          await apiRequest(f, "PATCH", "/api/v1/notes/" + a.note.id, {
            body: { expected_version: 1, deck_id: b.deck.id },
          })
        ).status,
        404,
      );
      const move = await apiRequest(f, "PATCH", "/api/v1/notes/" + a.note.id, {
        body: { expected_version: 1, deck_id: dest.deck.id },
      });
      assert.equal(move.status, 200);
      assert.equal(move.json().version, 2);
      assert.deepEqual(await snapshot(), before);
      assert.equal(await stats(a.deck.id), 0);
      assert.equal(await stats(dest.deck.id), 1);
      assert.equal(
        (
          await apiRequest(
            f,
            "DELETE",
            `/api/v1/notes/${a.note.id}?expected_version=1`,
          )
        ).status,
        409,
      );
      const path = `/api/v1/notes/${a.note.id}?expected_version=2`,
        headers = { "idempotency-key": randomUUID() };
      for (let i = 0; i < 2; i++)
        assert.equal(
          (await apiRequest(f, "DELETE", path, { headers })).status,
          204,
        );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/notes/" + a.note.id)).status,
        404,
      );
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/notes/${a.note.id}/cards`)).status,
        404,
      );
      assert.equal(await stats(), 1);
      assert.equal(await stats(dest.deck.id), 0);
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/reviews/" + reviewId)).status,
        200,
      );
      const deletedIds = new Set(a.cards.map((c) => String(c.id)));
      assert.deepEqual(
        await snapshot(),
        before.filter((c) => !deletedIds.has(String(c.id))),
      );
    } finally {
      await f.close();
    }
  },
);
