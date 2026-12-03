import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
async function snapshot(f, who) {
  const result = {};
  for (const table of [
    "profiles",
    "user_settings",
    "decks",
    "notes",
    "cards",
    "templates",
    "review_log",
    "statistics_events",
    "sessions",
    "media_assets",
    "note_media",
    "jobs",
    "mutation_receipts",
    "review_receipts",
  ])
    result[table] = (
      await f.admin.query(
        `SELECT row_to_json(t) AS row FROM product.${table} t WHERE user_id=$1 ORDER BY to_jsonb(t)::text`,
        [who.context.userId],
      )
    ).rows;
  return result;
}
test(
  "every product route rejects foreign IDs, missing auth and owner overrides",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b"),
        asset = randomUUID(),
        job = randomUUID();
      await f.admin.query(
        "INSERT INTO product.media_assets(id,user_id,storage_key,byte_size,sha256) VALUES($1,$2,$3,0,$4)",
        [
          asset,
          f.b.context.userId,
          `private/${f.b.context.userId}/${asset}`,
          "a".repeat(64),
        ],
      );
      await f.admin.query(
        "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,note_id,payload) VALUES($1,$2,'image',$3,$4,$5)",
        [
          job,
          f.b.context.userId,
          randomUUID(),
          b.note.id,
          { prompt: "secret-b" },
        ],
      );
      const beforeA = await snapshot(f, f.a),
        beforeB = await snapshot(f, f.b);
      const answer = {
        review_id: randomUUID(),
        card_id: String(b.cards[0].id),
        expected_version: 1,
        expected_note_version: 1,
        rating: 3,
      };
      const forbidden = [
        ["GET", `/notes/${b.note.id}`],
        ["GET", `/cards/${b.cards[0].id}`],
        ["GET", `/cards/${b.cards[0].id}/preview`],
        [
          "PATCH",
          `/decks/${b.deck.id}`,
          { expected_version: 1, path: "Attack" },
        ],
        ["DELETE", `/decks/${b.deck.id}?expected_version=1`],
        [
          "PATCH",
          `/notes/${b.note.id}`,
          { expected_version: 1, fields: { word: "attack" } },
        ],
        ["DELETE", `/notes/${b.note.id}?expected_version=1`],
        [
          "PATCH",
          `/notes/${a.note.id}`,
          { expected_version: 1, deck_id: b.deck.id },
        ],
        [
          "POST",
          "/notes",
          {
            deck_id: b.deck.id,
            note_type: "english_context",
            fields: { word: "attack" },
          },
        ],
        ["POST", "/reviews", answer],
        ["GET", `/study/next?deck_id=${b.deck.id}`],
        ["GET", `/statistics?deck_id=${b.deck.id}`],
        ["GET", `/media/${asset}/download`],
        ["GET", `/media/${asset}/content?ticket=forged`],
        ["POST", "/imports", { deck_id: a.deck.id, asset_id: asset }],
        ["GET", `/jobs/${job}`],
        ["DELETE", `/jobs/${job}`],
        ["GET", "/notes/9223372036854775807"],
        ["GET", `/reviews/${randomUUID()}`],
      ];
      for (const [method, path, body] of forbidden) {
        const r = await apiRequest(f, method, `/api/v1${path}`, { body });
        assert.equal(r.status, 404, `${method} ${path}`);
        assert.equal(r.json().error.code, "NOT_FOUND");
        assert.equal(r.data.includes(Buffer.from("secret-b")), false);
      }
      for (const path of [
        "/me",
        "/decks",
        "/notes",
        "/cards",
        "/study/next",
        "/statistics",
      ])
        assert.equal(
          (
            await apiRequest(
              f,
              "GET",
              `/api/v1${path}?user_id=${f.b.context.userId}`,
            )
          ).status,
          400,
          path,
        );
      const overrides = [
        ["PATCH", "/me", { expected_version: 1, display_name: "attack" }],
        ["POST", "/decks", { path: "Attack", daily_new_limit: 1 }],
        [
          "POST",
          "/notes",
          {
            deck_id: a.deck.id,
            note_type: "english_context",
            fields: { word: "attack" },
          },
        ],
        ["POST", "/reviews", { ...answer, card_id: String(a.cards[0].id) }],
        ["POST", "/imports", { deck_id: a.deck.id, asset_id: asset }],
      ];
      for (const [method, path, body] of overrides)
        assert.equal(
          (
            await apiRequest(f, method, `/api/v1${path}`, {
              body: { ...body, user_id: f.b.context.userId },
            })
          ).status,
          400,
        );
      const protectedRoutes = [
        ...forbidden,
        ...overrides,
        ["GET", "/me"],
        ["GET", "/decks"],
        ["GET", "/notes"],
        ["GET", "/cards"],
        ["GET", "/statistics"],
        ["POST", "/media"],
        ["POST", "/auth/session"],
        ["POST", "/auth/logout"],
        ["POST", "/account/exports"],
        ["POST", "/account/deletion"],
      ];
      for (const token of [null, "invalid"])
        for (const [method, path, body] of protectedRoutes)
          assert.equal(
            (await apiRequest(f, method, `/api/v1${path}`, { body, token }))
              .status,
            401,
            `${token} ${method} ${path}`,
          );
      assert.deepEqual(await snapshot(f, f.a), beforeA);
      assert.deepEqual(await snapshot(f, f.b), beforeB);
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/health", { token: null })).status,
        200,
      );
    } finally {
      await f.close();
    }
  },
);
