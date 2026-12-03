import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "note search and deck filters stay within the verified owner",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "secret-a"),
        b = await seedCollection(f, f.b, "secret-b");
      const list = await apiRequest(f, "GET", "/api/v1/notes?q=secret");
      assert.equal(list.status, 200);
      assert.deepEqual(
        list.json().items.map((n) => n.id),
        [String(a.note.id)],
      );
      assert.equal(list.data.includes(Buffer.from("secret-b")), false);
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/notes?deck_id=${b.deck.id}`))
          .status,
        404,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/notes?q=%25")).json().items.length,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "note deletion preserves durable owner statistics and never deletes a foreign note",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b, "secret-b");
      await f.admin.query(
        "INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,capture_source) VALUES($1,910001,$2,$3,0,now(),3,2,'live')",
        [f.a.context.userId, a.cards[0].id, a.note.id],
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "DELETE",
            `/api/v1/notes/${b.note.id}?expected_version=1`,
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "DELETE",
            `/api/v1/notes/${a.note.id}?expected_version=1`,
          )
        ).status,
        204,
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int AS n FROM product.cards WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rows[0].n,
        1,
      );
      assert.equal(
        (
          await apiRequest(f, "GET", `/api/v1/notes/${b.note.id}`, {
            token: "b",
          })
        ).status,
        200,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "moving a note requires an owned destination and retains its three schedules",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
          [a.note.id],
        )
      ).rows;
      assert.equal(
        (
          await apiRequest(f, "PATCH", `/api/v1/notes/${a.note.id}`, {
            body: { expected_version: 1, deck_id: b.deck.id },
          })
        ).status,
        404,
      );
      const deck = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "Destination", daily_new_limit: 20 },
        })
      ).json();
      const moved = await apiRequest(f, "PATCH", `/api/v1/notes/${a.note.id}`, {
        body: { expected_version: 1, deck_id: deck.id },
      });
      assert.equal(moved.status, 200);
      assert.equal(moved.json().deck_id, deck.id);
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
            [a.note.id],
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
  "note editing preserves every schedule and rejects foreign edits",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a, "before"),
        b = await seedCollection(f, f.b, "secret-b");
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.context.userId],
        )
      ).rows;
      const r = await apiRequest(f, "PATCH", `/api/v1/notes/${a.note.id}`, {
        body: { expected_version: 1, fields: { word: "after" } },
      });
      assert.equal(r.status, 200);
      assert.equal(r.json().version, 2);
      assert.equal(r.json().fields.word, "after");
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [f.a.context.userId],
          )
        ).rows,
        before,
      );
      assert.equal(
        (
          await apiRequest(f, "PATCH", `/api/v1/notes/${b.note.id}`, {
            body: { expected_version: 1, fields: { word: "attack" } },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(f, "PATCH", `/api/v1/notes/${a.note.id}`, {
            body: { expected_version: 1, fields: { word: "stale" } },
          })
        ).status,
        409,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "note creation owns the deck and creates only fresh cards",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      const body = {
        deck_id: a.deck.id,
        note_type: "english_context",
        fields: { word: "new-word", sentence: "A new-word example." },
      };
      const r = await apiRequest(f, "POST", "/api/v1/notes", { body });
      assert.equal(r.status, 201);
      const cards = (
        await f.admin.query(
          "SELECT state,reps FROM product.cards WHERE user_id=$1 AND note_id=$2",
          [f.a.context.userId, r.json().id],
        )
      ).rows;
      assert.equal(cards.length, 4);
      assert.ok(cards.every((c) => c.state === 0 && c.reps === 0));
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
            body: { ...body, fields: { word: "attack", stability: "99" } },
          })
        ).status,
        400,
      );
    } finally {
      await f.close();
    }
  },
);

test('creating from an owned reviewed job preserves highlight and quality metadata and rejects substitution', {skip:!isolationConfigured}, async()=>{
 const f=await isolationFixture();try{
  const{reviewedFixture}=await import('./helpers/reviewed-vocabulary.mjs'),{randomUUID}=await import('node:crypto'),{reviewedNoteFields}=await import('../src/english-import-quality.mjs'),{plainRich}=await import('../src/product/rich-content.mjs');
  const own=await seedCollection(f,f.a),foreign=await seedCollection(f,f.b),candidate=reviewedFixture({word:'meticulous',meaning_en:'Showing great care and attention.',meaning_ru:'Очень тщательный.'});candidate.quality_review=JSON.parse(candidate.fields_json).QualityReview;
  const checked=reviewedNoteFields(candidate),id=randomUUID();
  await f.admin.query("INSERT INTO product.jobs(id,user_id,kind,idempotency_key,deck_id,status,payload,result) VALUES($1,$2,'dictionary',$3,$4,'completed','{}',$5)",[id,f.a.context.userId,randomUUID(),own.deck.id,{reviewed_fields:checked}]);
  const fields=Object.fromEntries(['word','transcription','meaning_en','meaning_ru','sentence','extra','synonyms'].map(k=>[k,plainRich(checked[k])]));fields.HintEN=candidate.hint_en;
  const result=await apiRequest(f,'POST','/api/v1/notes',{body:{deck_id:own.deck.id,note_type:'english_context',fields,suggestion_job_id:id}});assert.equal(result.status,201);
  const row=(await f.admin.query('SELECT sentence,fields_json FROM product.notes WHERE user_id=$1 AND id=$2',[f.a.context.userId,result.json().id])).rows[0];assert.match(row.sentence,/<b>/);assert.equal(JSON.parse(row.fields_json).QualityReview.status,'approved');
  assert.equal((await apiRequest(f,'POST','/api/v1/notes',{body:{deck_id:own.deck.id,note_type:'english_context',fields:{...fields,meaning_ru:'Подменённый смысл.'},suggestion_job_id:id}})).status,400);
  assert.equal((await apiRequest(f,'POST','/api/v1/notes',{token:'b',body:{deck_id:foreign.deck.id,note_type:'english_context',fields,suggestion_job_id:id}})).status,404);
 }finally{await f.close()}
});
