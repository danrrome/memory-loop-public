import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "statistics aggregate only owner data and preserve deleted collection events",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b");
      for (const [who, data, count] of [
        [f.a, a, 1],
        [f.b, b, 3],
      ])
        for (let i = 1; i <= count; i++)
          await f.admin.query(
            "INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,scheduled_days_before,capture_source) VALUES($1,$2,$3,$4,0,now(),3,2,30,'live')",
            [who.context.userId, i, data.cards[0].id, data.note.id],
          );
      const r = await apiRequest(f, "GET", "/api/v1/statistics");
      assert.equal(r.status, 200);
      assert.equal(r.json().summary.answers, 1);
      assert.equal(r.data.includes(Buffer.from("secret-b")), false);
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/statistics?deck_id=${b.deck.id}`))
          .status,
        404,
      );
      await apiRequest(
        f,
        "DELETE",
        `/api/v1/notes/${a.note.id}?expected_version=1`,
      );
      const deleted = await apiRequest(f, "GET", "/api/v1/statistics");
      assert.equal(deleted.json().summary.answers, 1);
      assert.equal(deleted.json().collection.notes, 0);
    } finally {
      await f.close();
    }
  },
);
