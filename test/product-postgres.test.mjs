import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createProductPool, assertRehearsalDatabase } from "../src/product/database.mjs";
import { migrateProductDatabase, migrationDirectory } from "../src/product/migrations.mjs";

const configured = Boolean(process.env.PRODUCT_TEST_DATABASE_URL);
async function fixture(action) {
  const pool = createProductPool({ ...process.env, PRODUCT_DATABASE_URL: process.env.PRODUCT_TEST_DATABASE_URL });
  await migrateProductDatabase(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const owner = randomUUID(), other = randomUUID();
    await client.query("INSERT INTO product.users(id) VALUES ($1),($2)", [owner, other]);
    await action(client, owner, other);
  } finally { await client.query("ROLLBACK"); client.release(); await pool.end(); }
}
test("profiles and settings belong to an existing account", { skip: !configured }, async () => {
  await fixture(async (client, owner) => {
    await client.query("INSERT INTO product.profiles(user_id, display_name) VALUES($1, 'Test learner')", [owner]);
    await client.query("INSERT INTO product.user_settings(user_id) VALUES($1)", [owner]);
    assert.equal((await client.query("SELECT study_timezone FROM product.user_settings WHERE user_id=$1", [owner])).rows[0].study_timezone, "Europe/London");
    await client.query("DELETE FROM product.users WHERE id=$1", [owner]);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM product.profiles WHERE user_id=$1", [owner])).rows[0].n, 0);
  });
});
test("deck paths are unique within the owner, not across accounts", { skip: !configured }, async () => {
  await fixture(async (client, owner, other) => {
    await client.query("INSERT INTO product.decks(user_id,name,path) VALUES ($1,'English','English'),($2,'English','English')", [owner, other]);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM product.decks WHERE user_id IN ($1,$2)", [owner, other])).rows[0].n, 2);
    await client.query("SAVEPOINT duplicate");
    await assert.rejects(client.query("INSERT INTO product.decks(user_id,name,path) VALUES ($1,'English','English')", [owner]), { code: "23505" });
    await client.query("ROLLBACK TO SAVEPOINT duplicate");
  });
});
test("source GUIDs are per-owner and note content remains exact text", { skip: !configured }, async () => {
  await fixture(async (client, owner, other) => {
    const { rows: decks } = await client.query("INSERT INTO product.decks(user_id,name,path) VALUES ($1,'A','A'),($2,'A','A') RETURNING id", [owner, other]);
    const content = '{ "Sentence": "日本語 <b>example</b>" }';
    await client.query("INSERT INTO product.notes(user_id,deck_id,source_guid,word,fields_json) VALUES ($1,$2,'shared-guid','example',$5),($3,$4,'shared-guid','example',$5)", [owner, decks[0].id, other, decks[1].id, content]);
    assert.equal((await client.query("SELECT fields_json FROM product.notes WHERE user_id=$1", [owner])).rows[0].fields_json, content);
    await client.query("SAVEPOINT duplicate");
    await assert.rejects(client.query("INSERT INTO product.notes(user_id,deck_id,source_guid,word) VALUES ($1,$2,'shared-guid','example')", [owner, decks[0].id]), { code: "23505" });
    await client.query("ROLLBACK TO SAVEPOINT duplicate");
  });
});
test("card schedules retain double precision and timestamps retain microseconds", { skip: !configured }, async () => {
  await fixture(async (client, owner) => {
    const deck = (await client.query("INSERT INTO product.decks(user_id,name,path) VALUES($1,'A','A') RETURNING id", [owner])).rows[0].id;
    await client.query("INSERT INTO product.templates(user_id,ord,name,front,back,css) VALUES($1,0,'Test','{{Word}}','{{Sentence}}','')", [owner]);
    const note = (await client.query("INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'example') RETURNING id", [owner, deck])).rows[0].id;
    const stability = 3.141592653589793;
    const row = (await client.query("INSERT INTO product.cards(user_id,note_id,template_ord,due,stability,state,last_review) VALUES($1,$2,0,'2026-10-08T01:02:03.123456Z',$3,2,NULL) RETURNING *", [owner, note, stability])).rows[0];
    assert.equal(row.stability, stability); assert.match(row.due, /\.123456/); assert.equal(row.last_review, null);
  });
});
test("durable statistics survive missing cards but are deleted with the account", { skip: !configured }, async () => {
  await fixture(async (client, owner) => {
    await client.query("INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,capture_source) VALUES($1,900001,900002,900003,0,'2026-10-08T00:00:00Z',3,2,'legacy')", [owner]);
    const event = (await client.query("SELECT scheduled_days_before,last_review_before FROM product.statistics_events WHERE user_id=$1", [owner])).rows[0];
    assert.deepEqual(event, { scheduled_days_before: null, last_review_before: null });
    await client.query("DELETE FROM product.users WHERE id=$1", [owner]);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1", [owner])).rows[0].n, 0);
  });
});
test("media and job retries belong to the account", { skip: !configured }, async () => {
  await fixture(async (client, owner, other) => {
    const key = randomUUID();
    await client.query("INSERT INTO product.jobs(id,user_id,kind,idempotency_key) VALUES ($1,$2,'import',$5),($3,$4,'import',$5)", [randomUUID(), owner, randomUUID(), other, key]);
    await client.query("INSERT INTO product.media_assets(id,user_id,storage_key,legacy_path,byte_size,sha256) VALUES($1,$2,$3,'test.png',4,$4)", [randomUUID(), owner, `${owner}/test.png`, 'a'.repeat(64)]);
    await client.query("SAVEPOINT duplicate");
    await assert.rejects(client.query("INSERT INTO product.jobs(id,user_id,kind,idempotency_key) VALUES($1,$2,'import',$3)", [randomUUID(), owner, key]), { code: "23505" });
    await client.query("ROLLBACK TO SAVEPOINT duplicate");
    await client.query("DELETE FROM product.users WHERE id=$1", [owner]);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM product.media_assets WHERE user_id=$1", [owner])).rows[0].n, 0);
  });
});
test("foreign keys reject cross-account deck, note, card, template, media and job links", { skip: !configured }, async () => {
  await fixture(async (client, owner, other) => {
    const ownDeck = (await client.query("INSERT INTO product.decks(user_id,name,path) VALUES($1,'A','A') RETURNING id", [owner])).rows[0].id;
    const otherDeck = (await client.query("INSERT INTO product.decks(user_id,name,path) VALUES($1,'B','B') RETURNING id", [other])).rows[0].id;
    const ownNote = (await client.query("INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'A') RETURNING id", [owner, ownDeck])).rows[0].id;
    const otherNote = (await client.query("INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'B') RETURNING id", [other, otherDeck])).rows[0].id;
    await client.query("INSERT INTO product.templates(user_id,ord,name,front,back,css) VALUES($1,11,'A','','',''),($2,22,'B','','','')", [owner, other]);
    const otherCard = (await client.query("INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,22,now()) RETURNING id", [other, otherNote])).rows[0].id;
    const asset = randomUUID();
    await client.query("INSERT INTO product.media_assets(id,user_id,storage_key,byte_size,sha256) VALUES($1,$2,$3,0,$4)", [asset, other, `${other}/asset`, 'b'.repeat(64)]);
    const attempts = [
      ["INSERT INTO product.notes(user_id,deck_id,word) VALUES($1,$2,'bad')", [owner, otherDeck]],
      ["INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,11,now())", [owner, otherNote]],
      ["INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,22,now())", [owner, ownNote]],
      ["UPDATE product.decks SET parent_id=$2 WHERE user_id=$1", [owner, otherDeck]],
      ["INSERT INTO product.review_log(user_id,card_id,rating,reviewed_at,due_before,due_after,state_before,state_after,scheduled_days,stability,difficulty) VALUES($1,$2,3,now(),now(),now(),2,2,1,1,1)", [owner, otherCard]],
      ["INSERT INTO product.note_media(user_id,note_id,asset_id,role) VALUES($1,$2,$3,'image')", [owner, ownNote, asset]],
      ["INSERT INTO product.jobs(id,user_id,kind,idempotency_key,note_id) VALUES($1,$2,'audio',$3,$4)", [randomUUID(), owner, randomUUID(), otherNote]],
      ["INSERT INTO product.jobs(id,user_id,kind,idempotency_key,deck_id) VALUES($1,$2,'import',$3,$4)", [randomUUID(), owner, randomUUID(), otherDeck]],
    ];
    for (const [sql, values] of attempts) {
      await client.query("SAVEPOINT attack");
      await assert.rejects(client.query(sql, values), { code: "23503" });
      await client.query("ROLLBACK TO SAVEPOINT attack");
    }
    await client.query("INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,capture_source) VALUES($1,910001,910002,$2,11,now(),3,2,'live')", [owner, ownNote]);
    await client.query("DELETE FROM product.notes WHERE user_id=$1 AND id=$2", [owner, ownNote]);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1", [owner])).rows[0].n, 1);
  });
});
test("due and statistics queries have ordered owner-prefixed index access", { skip: !configured }, async () => {
  await fixture(async (client, owner) => {
    // Tiny fixtures normally choose a sequential scan; disabling it checks index usability.
    await client.query("SET LOCAL enable_seqscan=off");
    const due = (await client.query("EXPLAIN (FORMAT JSON) SELECT id,due FROM product.cards WHERE user_id=$1 AND due<now() ORDER BY due,id LIMIT 20", [owner])).rows[0]['QUERY PLAN'];
    const stats = (await client.query("EXPLAIN (FORMAT JSON) SELECT review_id,occurred_at FROM product.statistics_events WHERE user_id=$1 AND occurred_at>=now()-interval '30 days' ORDER BY occurred_at,review_id", [owner])).rows[0]['QUERY PLAN'];
    assert.match(JSON.stringify(due), /cards_owner_due_idx/);
    assert.match(JSON.stringify(stats), /statistics_owner_time_idx/);
    assert.doesNotMatch(JSON.stringify(due), /"Node Type":"Sort"/);
  });
});
test("the rehearsal guard refuses a normal database even on a local cluster", { skip: !configured }, async () => {
  const url=new URL(process.env.PRODUCT_TEST_DATABASE_URL);url.pathname='/postgres';
  const pool=createProductPool({...process.env,PRODUCT_DATABASE_URL:url.toString()});
  const client=await pool.connect();
  try {await assert.rejects(assertRehearsalDatabase(client),{code:'REHEARSAL_DATABASE_REQUIRED'});}
  finally {client.release();await pool.end();}
});
test("PostgreSQL migrations are concurrent-safe, immutable and atomic", { skip: !configured }, async () => {
  const pool = createProductPool({ ...process.env, PRODUCT_DATABASE_URL: process.env.PRODUCT_TEST_DATABASE_URL });
  const directory = await mkdtemp(join(tmpdir(), "memory-loop-migrations-"));
  try {
    const results = await Promise.all([migrateProductDatabase(pool), migrateProductDatabase(pool)]);
    assert.equal(results.filter(r => r.applied.length).length <= 1, true);
    assert.equal((await migrateProductDatabase(pool)).applied.length, 0);
    await cp(migrationDirectory, directory, { recursive: true });
    await writeFile(join(directory, "999_failure.sql"), "CREATE TABLE product.failure_probe(id int); SELECT 1/0;");
    await assert.rejects(migrateProductDatabase(pool, { directory }), { code: "22012" });
    assert.equal((await pool.query("SELECT to_regclass('product.failure_probe') AS name")).rows[0].name, null);
    await rm(join(directory, "999_failure.sql"));
    const first = join(directory, "000_schema.sql");
    await writeFile(first, (await readFile(first, "utf8")) + "\n-- changed\n");
    await assert.rejects(migrateProductDatabase(pool, { directory }), { code: "MIGRATION_HISTORY_CHANGED" });
  } finally { await pool.end(); await rm(directory, { recursive: true, force: true }); }
});
