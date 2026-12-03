import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "editing words, meanings, usage and HintEN preserves every schedule and imported metadata; stale edits do not overwrite",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      await f.admin.query(
        "UPDATE product.notes SET fields_json=$2,audio='[sound:original.wav]',image='<img src=original.png>',extra='<b>Original usage</b>' WHERE id=$1",
        [
          a.note.id,
          JSON.stringify({
            HintEN: "Old hint",
            ImportedPrivateField: "unchanged",
          }),
        ],
      );
      await f.admin.query(
        "UPDATE product.cards SET state=2,reps=9,stability=18,difficulty=4,scheduled_days=8,last_review=now()-interval '4 days',due=now()+interval '4 days' WHERE note_id=$1",
        [a.note.id],
      );
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=ANY($1::uuid[]) ORDER BY id",
          [[f.a.context.userId, f.b.context.userId]],
        )
      ).rows;
      const fields = {
        word: "appeal to",
        meaning_en: "To be attractive",
        meaning_ru: "нравиться",
        sentence: "This appeals to me.",
        HintEN: "To be attractive to someone",
        extra: "Long usage: " + "Use with a complement. ".repeat(500),
      };
      const saved = await apiRequest(f, "PATCH", "/api/v1/notes/" + a.note.id, {
        body: { expected_version: 1, fields },
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.json().version, 2);
      assert.equal(saved.json().fields.HintEN, fields.HintEN);
      assert.equal(saved.json().fields.extra, fields.extra);
      const row = (
        await f.admin.query("SELECT * FROM product.notes WHERE id=$1", [
          a.note.id,
        ])
      ).rows[0];
      assert.equal(
        JSON.parse(row.fields_json).ImportedPrivateField,
        "unchanged",
      );
      assert.equal(row.audio, "[sound:original.wav]");
      assert.equal(row.image, "<img src=original.png>");
      const stale = await apiRequest(f, "PATCH", "/api/v1/notes/" + a.note.id, {
        body: { expected_version: 1, fields: { word: "overwrite" } },
      });
      assert.equal(stale.status, 409);
      assert.equal(stale.json().error.code, "STALE_VERSION");
      assert.equal(
        (
          await apiRequest(f, "PATCH", "/api/v1/notes/" + b.note.id, {
            body: { expected_version: 1, fields: { word: "foreign" } },
          })
        ).status,
        404,
      );
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=ANY($1::uuid[]) ORDER BY id",
            [[f.a.context.userId, f.b.context.userId]],
          )
        ).rows,
        before,
      );
    } finally {
      await f.close();
    }
  },
);
