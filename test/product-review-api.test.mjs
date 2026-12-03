import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";
import { submitReview } from "../src/product/reviews.mjs";
const answer = (card) => ({
  review_id: randomUUID(),
  card_id: String(card.id),
  expected_version: 1,
  expected_note_version: 1,
  rating: 3,
});
test(
  "a live review keeps the resolved owner algorithm snapshot after later settings changes",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        parameters = {
          request_retention: 0.85,
          maximum_interval: 60,
          enable_fuzz: false,
          learning_steps: ["2m", "15m"],
        };
      await f.admin.query(
        "UPDATE product.user_settings SET fsrs_parameters=$2,study_timezone='Asia/Tokyo',updated_at=now() WHERE user_id=$1",
        [f.a.context.userId, parameters],
      );
      const result = await apiRequest(f, "POST", "/api/v1/reviews", {
        body: answer(a.cards[0]),
      });
      assert.equal(result.status, 200);
      const snapshot = (
        await f.admin.query(
          "SELECT scheduler_snapshot FROM product.review_log WHERE user_id=$1",
          [f.a.context.userId],
        )
      ).rows[0].scheduler_snapshot;
      assert.equal(snapshot.scheduler_version, "ts-fsrs@5.4.1/calendar-v1");
      assert.equal(snapshot.study_time_zone, "Asia/Tokyo");
      assert.ok(Number.isFinite(Date.parse(snapshot.settings_updated_at)));
      assert.equal(snapshot.parameters.request_retention, 0.85);
      assert.equal(snapshot.parameters.maximum_interval, 60);
      assert.deepEqual(snapshot.parameters.learning_steps, ["2m", "15m"]);
      assert.ok(snapshot.parameters.w.length >= 19);
      await f.admin.query(
        "UPDATE product.user_settings SET fsrs_parameters='{}',study_timezone='UTC' WHERE user_id=$1",
        [f.a.context.userId],
      );
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT scheduler_snapshot FROM product.review_log WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rows[0].scheduler_snapshot,
        snapshot,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "failure while saving the receipt rolls back the card, review and statistics",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        body = answer(a.cards[0]);
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.context.userId],
        )
      ).rows;
      const failingPool = {
        connect: async () => {
          const client = await f.api.connect();
          return {
            release: () => client.release(),
            query: (sql, ...args) => {
              if (String(sql).startsWith("INSERT INTO product.review_receipts"))
                throw Error("simulated receipt storage failure");
              return client.query(sql, ...args);
            },
          };
        },
      };
      await assert.rejects(
        withUserTransaction(failingPool, f.a.context, (c) =>
          submitReview(c, f.a.context, { body }),
        ),
        /simulated receipt storage failure/,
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
      assert.equal(
        (await apiRequest(f, "POST", "/api/v1/reviews", { body })).status,
        200,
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
          1,
        );
    } finally {
      await f.close();
    }
  },
);
test(
  "answers are owned, versioned and permanently idempotent",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      const otherBefore = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.b.context.userId],
        )
      ).rows;
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/reviews", {
            body: answer(b.cards[0]),
          })
        ).status,
        404,
      );
      const body = answer(a.cards[0]);
      const first = await apiRequest(f, "POST", "/api/v1/reviews", { body });
      assert.equal(first.status, 200);
      assert.equal(first.json().card_version, 2);
      const repeat = await apiRequest(f, "POST", "/api/v1/reviews", { body });
      assert.equal(repeat.status, 200);
      assert.deepEqual({ ...repeat.json(), replayed: false }, first.json());
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/reviews", {
            body: { ...body, rating: 4 },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await apiRequest(f, "GET", `/api/v1/reviews/${body.review_id}`, {
            token: "b",
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int AS n FROM product.review_log WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rows[0].n,
        1,
      );
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [f.b.context.userId],
          )
        ).rows,
        otherBefore,
      );
      await apiRequest(
        f,
        "DELETE",
        `/api/v1/notes/${a.note.id}?expected_version=1`,
      );
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/reviews/${body.review_id}`))
          .status,
        200,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "concurrent new answers cannot exceed the accounts deck quota",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a);
      await f.admin.query(
        "UPDATE product.decks SET daily_new_limit=1 WHERE id=$1",
        [a.deck.id],
      );
      const {
        rows: [n],
      } = await f.admin.query(
        "INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'second') RETURNING id",
        [f.a.context.userId, a.deck.id],
      );
      const {
        rows: [c],
      } = await f.admin.query(
        "INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,0,now()-interval '1 day') RETURNING *",
        [f.a.context.userId, n.id],
      );
      const results = await Promise.all([
        apiRequest(f, "POST", "/api/v1/reviews", { body: answer(a.cards[0]) }),
        apiRequest(f, "POST", "/api/v1/reviews", { body: answer(c) }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rows[0].n,
        1,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "same-ID races replay one receipt; independent old answers and edited notes are rejected",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        body = answer(a.cards[0]);
      const same = await Promise.all([
        apiRequest(f, "POST", "/api/v1/reviews", { body }),
        apiRequest(f, "POST", "/api/v1/reviews", { body }),
      ]);
      assert.deepEqual(
        same.map((r) => r.status),
        [200, 200],
      );
      assert.deepEqual(same.map((r) => r.json().replayed).sort(), [
        false,
        true,
      ]);
      const second = await seedCollection(f, f.a, "race");
      const different = await Promise.all([
        apiRequest(f, "POST", "/api/v1/reviews", {
          body: answer(second.cards[0]),
        }),
        apiRequest(f, "POST", "/api/v1/reviews", {
          body: answer(second.cards[0]),
        }),
      ]);
      assert.deepEqual(different.map((r) => r.status).sort(), [200, 409]);
      assert.equal(
        different.find((r) => r.status === 409).json().error.code,
        "STALE_VERSION",
      );
      const edited = await seedCollection(f, f.a, "edited");
      await f.admin.query(
        "UPDATE product.notes SET word=$2,version=version+1 WHERE id=$1",
        [edited.note.id, "changed"],
      );
      const stale = await apiRequest(f, "POST", "/api/v1/reviews", {
        body: answer(edited.cards[0]),
      });
      assert.equal(stale.status, 409);
      assert.equal(stale.json().error.code, "STALE_VERSION");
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
          2,
        );
    } finally {
      await f.close();
    }
  },
);
