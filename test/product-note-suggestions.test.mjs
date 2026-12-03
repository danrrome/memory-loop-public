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
  "manual notes require an owned deck and replay once with four cards and a separate hint",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b),
        body = {
          deck_id: a.deck.id,
          note_type: "english_context",
          fields: {
            word: "appeal",
            HintEN: "A serious request",
            meaning_ru: "просьба",
          },
        },
        headers = { "idempotency-key": randomUUID() };
      const first = await apiRequest(f, "POST", "/api/v1/notes", {
          body,
          headers,
        }),
        again = await apiRequest(f, "POST", "/api/v1/notes", { body, headers });
      assert.equal(first.status, 201);
      assert.deepEqual(first.json(), again.json());
      assert.equal(first.json().fields.HintEN, body.fields.HintEN);
      assert.equal(
        (
          await apiRequest(f, "GET", `/api/v1/notes/${first.json().id}/cards`)
        ).json().items.length,
        4,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/notes", {
            body: { ...body, deck_id: b.deck.id },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/notes", {
            body: { ...body, fields: { word: " " } },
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
  "legacy suggestion endpoint cannot bypass the background queue or invoke paid providers",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      let calls = 0;
      const options = {
        body: { deck_id: a.deck.id, word: "appeal", mode: "ai" },
        headers: { "idempotency-key": randomUUID() },
        noteSuggestions: {
          aiEnabled: true,
          enrich: async () => {
            calls++;
            throw Error("private");
          },
        },
      };
      const r = await apiRequest(
        f,
        "POST",
        "/api/v1/notes/suggestions",
        options,
      );
      assert.equal(r.status, 200);
      assert.equal(r.json().warning_code, "BACKGROUND_REQUIRED");
      assert.deepEqual(
        (
          await apiRequest(f, "POST", "/api/v1/notes/suggestions", options)
        ).json(),
        r.json(),
      );
      assert.equal(calls, 0);
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/notes/suggestions", {
            ...options,
            headers: {},
            body: { ...options.body, deck_id: b.deck.id },
          })
        ).status,
        404,
      );
    } finally {
      await f.close();
    }
  },
);
