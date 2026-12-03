import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
for (const [now, start, today, end] of [
  [
    "2026-03-29T12:00:00Z",
    "2026-03-22T22:00:00Z",
    "2026-03-28T22:00:00Z",
    "2026-03-29T21:00:00Z",
  ],
  [
    "2026-10-25T12:00:00Z",
    "2026-10-18T21:00:00Z",
    "2026-10-24T21:00:00Z",
    "2026-10-25T22:00:00Z",
  ],
])
  test(
    "statistics uses complete local DST days, including the start and excluding the next day: " +
      now,
    { skip: !isolationConfigured },
    async () => {
      const f = await isolationFixture();
      try {
        const a = await seedCollection(f, f.a);
        await f.admin.query(
          "UPDATE product.user_settings SET study_timezone='Europe/Kyiv' WHERE user_id=$1",
          [f.a.context.userId],
        );
        const times = [
          new Date(Date.parse(start) - 1).toISOString(),
          start,
          today,
          new Date(Date.parse(end) - 1).toISOString(),
          end,
        ];
        for (const [index, date] of times.entries())
          await f.admin.query(
            "INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,scheduled_days_before,capture_source) VALUES($1,$2,$3,$4,0,$5,3,2,30,'legacy')",
            [f.a.context.userId, index + 1, a.cards[0].id, a.note.id, date],
          );
        const r = await apiRequest(f, "GET", "/api/v1/statistics?period=7", {
          clock: () => new Date(now),
        });
        assert.equal(r.status, 200);
        const s = r.json();
        assert.equal(s.summary.answers, 3);
        assert.equal(s.today.answers, 2);
        assert.equal(s.today.introduced, 0);
        assert.equal(s.daily.length, 7);
        assert.equal(s.recall.total, 2);
        assert.equal(s.range.timeZone, "Europe/Kyiv");
      } finally {
        await f.close();
      }
    },
  );
