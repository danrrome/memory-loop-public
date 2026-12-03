import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "deck lists and signed cursors cannot cross owners",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      for (const who of [f.a, f.b])
        for (const path of ["IELTS", "Vocabulary"])
          await f.admin.query(
            "INSERT INTO product.decks(user_id,name,path) VALUES($1,$2,$2)",
            [who.context.userId, path],
          );
      const first = await apiRequest(f, "GET", "/api/v1/decks?limit=1");
      assert.equal(first.status, 200);
      assert.equal(first.json().items.length, 1);
      assert.ok(first.json().next_cursor);
      const cursor = encodeURIComponent(first.json().next_cursor);
      const second = await apiRequest(
        f,
        "GET",
        `/api/v1/decks?limit=1&cursor=${cursor}`,
      );
      assert.equal(second.status, 200);
      assert.equal(second.json().items[0].path, "Vocabulary");
      assert.equal(
        (
          await apiRequest(f, "GET", `/api/v1/decks?cursor=${cursor}`, {
            token: "b",
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            `/api/v1/decks?user_id=${f.b.context.userId}`,
          )
        ).status,
        400,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "deck deletion rejects foreign or occupied decks and deletes an owned empty deck",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const own = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "Empty", daily_new_limit: 10 },
        })
      ).json();
      assert.equal(
        (
          await apiRequest(
            f,
            "DELETE",
            `/api/v1/decks/${own.id}?expected_version=1`,
            { token: "b" },
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "DELETE",
            `/api/v1/decks/${own.id}?expected_version=2`,
          )
        ).status,
        409,
      );
      const r = await apiRequest(
        f,
        "DELETE",
        `/api/v1/decks/${own.id}?expected_version=1`,
      );
      assert.equal(r.status, 204);
      assert.equal(r.data.length, 0);
      const busy = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "Busy", daily_new_limit: 10 },
        })
      ).json();
      await f.admin.query(
        "INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'owned-note')",
        [f.a.context.userId, busy.id],
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "DELETE",
            `/api/v1/decks/${busy.id}?expected_version=1`,
          )
        ).status,
        409,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "deck rename updates only the owned subtree and rejects foreign targets",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const root = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "English", daily_new_limit: 20 },
        })
      ).json();
      const child = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "English::IELTS", daily_new_limit: 10 },
        })
      ).json();
      assert.equal(
        (
          await apiRequest(f, "PATCH", `/api/v1/decks/${root.id}`, {
            token: "b",
            body: { expected_version: 1, path: "Attack" },
          })
        ).status,
        404,
      );
      const rename = await apiRequest(f, "PATCH", `/api/v1/decks/${root.id}`, {
        body: { expected_version: 1, path: "Study" },
      });
      assert.equal(rename.status, 200);
      const list = (await apiRequest(f, "GET", "/api/v1/decks")).json();
      assert.equal(
        list.items.find((d) => d.id === child.id).path,
        "Study::IELTS",
      );
      assert.equal(
        (
          await apiRequest(f, "PATCH", `/api/v1/decks/${root.id}`, {
            body: { expected_version: 2, path: "Study::IELTS::Cycle" },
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
  "nested deck creation resolves only a parent belonging to the current owner",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/decks", {
            body: { path: "English", daily_new_limit: 20 },
          })
        ).status,
        201,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/decks", {
            token: "b",
            body: { path: "Only B", daily_new_limit: 20 },
          })
        ).status,
        201,
      );
      const own = await apiRequest(f, "POST", "/api/v1/decks", {
        body: { path: "English::IELTS", daily_new_limit: 10 },
      });
      assert.equal(own.status, 201);
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/decks", {
            body: { path: "Only B::Attack", daily_new_limit: 10 },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/decks", {
            body: {
              path: "Attack",
              daily_new_limit: 10,
              user_id: f.b.context.userId,
            },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/decks", {
            body: { path: "english::ielts", daily_new_limit: 10 },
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
  "single-deck counters select its own branch and never disclose a foreign deck",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const root = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "IELTS", daily_new_limit: 10 },
        })
      ).json();
      const child = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "IELTS::Verbs", daily_new_limit: 10 },
        })
      ).json();
      const { seedCollection } =
        await import("./helpers/product-isolation-fixture.mjs");
      const collection = await seedCollection(f, f.a, "branch");
      await f.admin.query("UPDATE product.notes SET deck_id=$2 WHERE id=$1", [
        collection.note.id,
        child.id,
      ]);
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            `/api/v1/decks/${root.id}?include_children=true`,
          )
        ).json().counters.new,
        3,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            `/api/v1/decks/${root.id}?include_children=false`,
          )
        ).json().counters.new,
        0,
      );
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/decks/${root.id}`, { token: "b" }))
          .status,
        404,
      );
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            `/api/v1/decks/${root.id}?include_children=bad`,
          )
        ).status,
        400,
      );
    } finally {
      await f.close();
    }
  },
);

test(
  "deck counters count cards, retain reviews at zero limit and respect each child limit",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const { seedCollection } =
        await import("./helpers/product-isolation-fixture.mjs");
      const collection = await seedCollection(f, f.a, "card-units"),
        id = collection.deck.id;
      const before = (await apiRequest(f, "GET", `/api/v1/decks/${id}`)).json();
      assert.equal(before.counters.new, 3); // Three seeded fixture cards, one note.
      await f.admin.query(
        "UPDATE product.cards SET state=CASE template_ord WHEN 0 THEN 0 WHEN 1 THEN 1 ELSE 2 END WHERE note_id=$1",
        [collection.note.id],
      );
      const changed = await apiRequest(f, "PATCH", `/api/v1/decks/${id}`, {
        body: { expected_version: 1, daily_new_limit: 0 },
      });
      assert.equal(changed.status, 200);
      const after = (await apiRequest(f, "GET", `/api/v1/decks/${id}`)).json();
      assert.deepEqual(after.counters, { new: 0, learn: 1, due: 1 });
      const parent = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "Parent", daily_new_limit: 0 },
        })
      ).json();
      const child = (
        await apiRequest(f, "POST", "/api/v1/decks", {
          body: { path: "Parent::Child", daily_new_limit: 2 },
        })
      ).json();
      await f.admin.query("UPDATE product.notes SET deck_id=$2 WHERE id=$1", [
        collection.note.id,
        child.id,
      ]);
      assert.deepEqual(
        (await apiRequest(f, "GET", `/api/v1/decks/${parent.id}`)).json()
          .counters,
        { new: 1, learn: 1, due: 1 },
      );
    } finally {
      await f.close();
    }
  },
);

test("imported path-only branches aggregate and study descendants without parent IDs", {skip:!isolationConfigured}, async()=>{
 const f=await isolationFixture();try{
  const owner=f.a.context.userId;
  const root=(await f.admin.query("INSERT INTO product.decks(user_id,name,path) VALUES($1,'English','English') RETURNING id::text",[owner])).rows[0];
  const branches=[];
  for(const path of ['English::IELTS','English::Movies','Englishish::Other']){
   const seeded=await seedCollection(f,f.a,path);
   await f.admin.query('UPDATE product.decks SET path=$2 WHERE id=$1',[seeded.deck.id,path]);branches.push(seeded);
  }
  const foreign=await seedCollection(f,f.b,'foreign');await f.admin.query("UPDATE product.decks SET path='English::Private' WHERE id=$1",[foreign.deck.id]);
  const list=(await apiRequest(f,'GET','/api/v1/decks?limit=100')).json().items;
  const row=list.find(d=>d.id===root.id),leaves=list.filter(d=>branches.slice(0,2).some(b=>b.deck.id===d.id));
  for(const key of ['new','learn','due'])assert.equal(row.counters[key],leaves.reduce((n,d)=>n+d.counters[key],0));
  assert.ok(row.counters.new>0);
  const cards=await apiRequest(f,'GET',`/api/v1/cards?deck_id=${root.id}&include_children=true`);assert.equal(cards.status,200);assert.equal(cards.json().items.length,6);
  assert.ok(cards.json().items.every(c=>branches.slice(0,2).some(b=>b.deck.id===c.deck_id)));
  assert.equal((await apiRequest(f,'GET',`/api/v1/cards?deck_id=${root.id}&include_children=false`)).json().items.length,0);
  const study=await apiRequest(f,'GET',`/api/v1/study/next?deck_id=${root.id}&include_children=true`);assert.equal(study.status,200);assert.ok(study.json().card);
 }finally{await f.close()}
});
