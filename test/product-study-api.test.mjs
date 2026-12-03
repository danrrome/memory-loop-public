import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "study queue and daily new quota use only the current owner",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b");
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.context.userId],
        )
      ).rows;
      const r = await apiRequest(f, "GET", "/api/v1/study/next");
      assert.equal(r.status, 200);
      assert.ok(a.cards.some((c) => String(c.id) === r.json().card.id));
      assert.equal(r.data.includes(Buffer.from("secret-b")), false);
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/study/next?deck_id=${b.deck.id}`))
          .status,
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
      await f.admin.query(
        "UPDATE product.decks SET daily_new_limit=0 WHERE id=$1",
        [a.deck.id],
      );
      const empty = await apiRequest(f, "GET", "/api/v1/study/next");
      assert.equal(empty.json().card, null);
      assert.equal(empty.json().empty_reason, "daily_limit");
    } finally {
      await f.close();
    }
  },
);
test(
  "rating preview rejects another owners card and leaves schedules unchanged",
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
      const r = await apiRequest(
        f,
        "GET",
        `/api/v1/cards/${a.cards[0].id}/preview`,
      );
      assert.equal(r.status, 200);
      assert.deepEqual(
        r.json().grade_options.map((x) => x.rating),
        [1, 3, 4],
      );
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/cards/${b.cards[0].id}/preview`))
          .status,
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
  "per-deck card quota and sibling burial retain due learning/reviews and other owners",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      await f.admin.query(
        "UPDATE product.decks SET daily_new_limit=1 WHERE id=$1",
        [a.deck.id],
      );
      const first = await apiRequest(f, "POST", "/api/v1/reviews", {
        body: {
          review_id: crypto.randomUUID(),
          card_id: String(a.cards[0].id),
          expected_version: 1,
          expected_note_version: 1,
          rating: 1,
        },
      });
      assert.equal(first.status, 200);
      const { availableCards } = await import("../src/product/study.mjs"),
        { withUserTransaction } =
          await import("../src/product/user-transaction.mjs");
      const now = new Date(Date.now() + 120000);
      const rows = await withUserTransaction(
        f.api,
        f.a.context,
        (c) => availableCards(c, f.a.context, { now }),
        { readOnly: true },
      );
      assert.deepEqual(
        rows.map((c) => String(c.id)),
        [String(a.cards[0].id)],
      );
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/study/next", { token: "b" })
        ).json().counters.new,
        3,
      );
      const {
        rows: [other],
      } = await f.admin.query(
        "INSERT INTO product.decks(user_id,name,path,daily_new_limit) VALUES($1,'Other','Other',2) RETURNING id",
        [f.a.context.userId],
      );
      const {
        rows: [note],
      } = await f.admin.query(
        "INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'other') RETURNING id",
        [f.a.context.userId, other.id],
      );
      await f.admin.query(
        "INSERT INTO product.cards(user_id,note_id,template_ord,due) SELECT $1,$2,n,now() FROM generate_series(0,2)n",
        [f.a.context.userId, note.id],
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/study/next")).json().counters.new,
        2,
      );
    } finally {
      await f.close();
    }
  },
);

test(
  "queue returns one versioned presentation snapshot and distinguishes waiting from quota",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a);
      const next = (
        await apiRequest(f, "GET", `/api/v1/study/next?deck_id=${a.deck.id}`)
      ).json();
      assert.equal(next.card.presentation.card_version, next.card.version);
      assert.equal(next.card.presentation.note_version, next.card.note_version);
      assert.equal(next.card.presentation.card_id, next.card.id);
      const result = await apiRequest(f, "POST", "/api/v1/reviews", {
        body: {
          review_id: crypto.randomUUID(),
          card_id: next.card.id,
          expected_version: next.card.version,
          expected_note_version: next.card.note_version,
          rating: 1,
        },
      });
      assert.equal(result.status, 200);
      const empty = (
        await apiRequest(f, "GET", `/api/v1/study/next?deck_id=${a.deck.id}`)
      ).json();
      assert.equal(empty.card, null);
      assert.equal(empty.empty_reason, "learning_wait");
      assert.ok(Date.parse(empty.next_due_at) > Date.now());
    } finally {
      await f.close();
    }
  },
);

test('a review can return its next question after commit without duplicating the saved answer', {skip:!isolationConfigured}, async()=>{
 const f=await isolationFixture();try{
  await seedCollection(f,f.a,'first');await seedCollection(f,f.a,'second');
  const initial=(await apiRequest(f,'GET','/api/v1/study/next')).json();assert.equal(initial.review_continuation,true);
  const body={review_id:crypto.randomUUID(),card_id:initial.card.id,expected_version:initial.card.version,expected_note_version:initial.card.note_version,rating:4};
  const saved=await apiRequest(f,'POST','/api/v1/reviews?next=true',{body});assert.equal(saved.status,200);assert.ok(saved.json().next.card);assert.notEqual(saved.json().next.card.note_id,initial.card.note_id);
  const repeat=await apiRequest(f,'POST','/api/v1/reviews?next=true',{body});assert.equal(repeat.status,200);assert.equal(repeat.json().replayed,true);
  assert.equal(Number((await f.admin.query('SELECT count(*) AS n FROM product.review_log WHERE user_id=$1',[f.a.context.userId])).rows[0].n),1);
 }finally{await f.close()}
});
test('failure to read a continuation does not erase or obscure a committed review', {skip:!isolationConfigured}, async()=>{
 const f=await isolationFixture();try{
  const own=await seedCollection(f,f.a),other=await seedCollection(f,f.b);
  const initial=(await apiRequest(f,'GET',`/api/v1/study/next?deck_id=${own.deck.id}`)).json().card;
  const body={review_id:crypto.randomUUID(),card_id:initial.id,expected_version:initial.version,expected_note_version:initial.note_version,rating:3};
  const saved=await apiRequest(f,'POST',`/api/v1/reviews?next=true&deck_id=${other.deck.id}`,{body});assert.equal(saved.status,200);assert.equal(saved.json().next,undefined);
  assert.equal((await apiRequest(f,'GET','/api/v1/reviews/'+body.review_id)).status,200);
 }finally{await f.close()}
});
