import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
const answer = (c) => ({
  review_id: randomUUID(),
  card_id: String(c.id),
  expected_version: 1,
  expected_note_version: 1,
  rating: 4,
});
// seedCollection uses wall-clock time. Calendar scenarios must remain valid
// after their fixed dates have passed on the machine running the tests.
async function makeDueBefore(f, collection, instant) {
  await f.admin.query(
    "UPDATE product.cards SET due=$3 WHERE user_id=$1 AND note_id=$2",
    [f.a.context.userId, collection.note.id, new Date(new Date(instant).getTime() - 86400000)],
  );
}
for (const [zone, before, after] of [
  ["Europe/Kyiv", "2026-10-24T20:59:59Z", "2026-10-24T21:00:00Z"],
  ["Europe/Kyiv", "2027-03-27T21:59:59Z", "2027-03-27T22:00:00Z"],
  ["Asia/Tokyo", "2026-10-24T14:59:59Z", "2026-10-24T15:00:00Z"],
])
  test(
    `new-card quotas and sibling deferral reset at owner midnight ${zone} ${after}`,
    { skip: !isolationConfigured },
    async () => {
      const f = await isolationFixture();
      try {
        const a = await seedCollection(f, f.a),
          other = await seedCollection(f, f.b);
        await makeDueBefore(f, a, before);
        await f.admin.query(
          "UPDATE product.user_settings SET study_timezone=$2 WHERE user_id=$1",
          [f.a.context.userId, zone],
        );
        await f.admin.query(
          "UPDATE product.decks SET daily_new_limit=1 WHERE id=$1",
          [a.deck.id],
        );
        const body = answer(a.cards[0]),
          posted = await apiRequest(f, "POST", "/api/v1/reviews", {
            body,
            clock: () => new Date(before),
          });
        assert.equal(posted.status, 200);
        assert.equal(posted.json().answered_at, new Date(before).toISOString());
        const old = (
          await apiRequest(
            f,
            "GET",
            `/api/v1/study/next?deck_id=${a.deck.id}`,
            { clock: () => new Date(before) },
          )
        ).json();
        assert.equal(old.card, null);
        assert.equal(old.empty_reason, "siblings_buried");
        assert.equal(old.next_due_at, new Date(after).toISOString());
        const next = (
          await apiRequest(
            f,
            "GET",
            `/api/v1/study/next?deck_id=${a.deck.id}`,
            { clock: () => new Date(after) },
          )
        ).json();
        assert.ok(a.cards.slice(1).some((c) => String(c.id) === next.card.id));
        assert.equal(next.counters.new, 1);
        assert.notEqual(next.study_date, old.study_date);
        assert.equal(next.study_time_zone, zone);
        assert.equal(
          (
            await apiRequest(
              f,
              "GET",
              `/api/v1/study/next?deck_id=${other.deck.id}`,
              { clock: () => new Date(after) },
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await apiRequest(f, "POST", "/api/v1/reviews", {
              body: { ...body, review_id: randomUUID(), reviewed_at: before },
              clock: () => new Date(after),
            })
          ).status,
          400,
        );
      } finally {
        await f.close();
      }
    },
  );
test(
  "acceptance uses the clock after the account lock, not the time the question or request began",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        before = "2026-10-24T20:59:59Z",
        after = "2026-10-24T21:00:00Z";
      await makeDueBefore(f, a, before);
      let calls = 0;
      await f.admin.query(
        "UPDATE product.user_settings SET study_timezone='Europe/Kyiv' WHERE user_id=$1",
        [f.a.context.userId],
      );
      const result = await apiRequest(f, "POST", "/api/v1/reviews", {
        body: answer(a.cards[0]),
        clock: () => new Date(++calls === 1 ? before : after),
      });
      assert.equal(result.status, 200);
      assert.equal(calls, 2);
      assert.equal(result.json().answered_at, new Date(after).toISOString());
      const event = (
        await f.admin.query(
          "SELECT occurred_at FROM product.statistics_events WHERE user_id=$1",
          [f.a.context.userId],
        )
      ).rows[0];
      assert.equal(
        new Date(event.occurred_at).toISOString(),
        new Date(after).toISOString(),
      );
    } finally {
      await f.close();
    }
  },
);
