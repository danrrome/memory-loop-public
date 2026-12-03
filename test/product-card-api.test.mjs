import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "card search shows only templates belonging to the owner",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b");
      const r = await apiRequest(f, "GET", "/api/v1/cards?q=secret");
      assert.equal(r.status, 200);
      assert.deepEqual(
        r.json().items.map((c) => c.id),
        a.cards.map((c) => String(c.id)),
      );
      assert.equal(r.data.includes(Buffer.from("secret-b")), false);
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/cards?deck_id=${b.deck.id}`))
          .status,
        404,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "card and note details return the same generic failure for foreign and unknown IDs",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b");
      const own = await apiRequest(f, "GET", `/api/v1/cards/${a.cards[0].id}`);
      assert.equal(own.status, 200);
      assert.equal(own.json().note.fields.word, "secret-a");
      for (const path of [
        `/api/v1/cards/${b.cards[0].id}`,
        "/api/v1/cards/9223372036854775807",
        `/api/v1/notes/${b.note.id}`,
      ]) {
        const r = await apiRequest(f, "GET", path);
        assert.equal(r.status, 404);
        assert.equal(r.json().error.code, "NOT_FOUND");
        assert.equal(r.data.includes(Buffer.from("secret-b")), false);
      }
    } finally {
      await f.close();
    }
  },
);

test("card summaries decode imported HTML entities without changing stored notes",async()=>{
 const {cardSummary}=await import('../src/product/cards.mjs');
 assert.equal(cardSummary({id:1,note_id:2,deck_id:3,state:0,due:new Date(),word:'noticeably&nbsp;'}).word,'noticeably');
 assert.equal(cardSummary({id:1,note_id:2,deck_id:3,state:0,due:new Date(),word:'<b>fish &amp; chips</b>'}).word,'fish & chips');
});
