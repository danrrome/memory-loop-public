import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { legacyFixture } from './helpers/product-fixture.mjs';
import { prepareLegacyImport, importLegacyCollection } from '../src/product/legacy-import.mjs';
import { localMediaPath, hashFile } from '../src/product/legacy-snapshot.mjs';
import { timestampMicros } from '../src/product/legacy-values.mjs';
import { createProductPool } from '../src/product/database.mjs';
import { migrateProductDatabase } from '../src/product/migrations.mjs';
import { verifyLegacyCollection } from '../src/product/legacy-verify.mjs';
import { legacyAuxiliaryTables } from '../src/product/legacy-schema.mjs';

function addModernTables(f) {
  const records = {};
  const db = new DatabaseSync(f.sqlitePath);
  try {
    db.exec('BEGIN');
    for (const [name, spec] of Object.entries(legacyAuxiliaryTables)) {
      const columns = Object.entries(spec.columns);
      db.exec(`CREATE TABLE ${name} (${columns.map(([key,type]) => `${key} ${type === 'text' || type === 'timestamptz' ? 'TEXT' : 'INTEGER'}`).join(',')})`);
      const row = Object.fromEntries(columns.map(([key,type]) => [key, type === 'timestamptz' ? '2026-11-08T00:00:00.123456Z' : type === 'text' ? key + ' — 日本語' : 1]));
      if (name === 'app_settings') row.again_delay_minutes = 10;
      if (name === 'note_jobs') { row.status = 'queued'; row.payload_json = '{ "word": "example" }'; }
      if (name === 'typing_review_receipts') row.result_json = '{ "correct": true, "rating": 4 }';
      records[name] = [row];
      db.prepare(`INSERT INTO ${name} VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(([key]) => row[key]));
    }
    const template = db.prepare('SELECT * FROM templates WHERE ord=0').get();
    db.prepare('INSERT INTO templates VALUES (?,?,?,?,?)').run(3, 'Typing', template.front, template.back, template.css);
    db.exec('INSERT INTO cards SELECT 2,note_id,3,due,stability,difficulty,elapsed_days,scheduled_days,learning_steps,reps,lapses,state,last_review FROM cards WHERE id=1');
    db.exec('COMMIT');
  } finally { db.close(); }
  return records;
}

test('current SQLite additions and fourth-card memory survive preflight; auxiliary changes affect the digest', async () => {
  const f = await legacyFixture();
  try {
    const expected = addModernTables(f), before = await hashFile(f.sqlitePath);
    const p = await prepareLegacyImport(f);
    assert.deepEqual(p.auxiliaryTables, expected);
    assert.equal(p.againDelayMinutes, 10);
    assert.equal(p.counts.typing_review_receipts, 1);
    assert.equal(p.counts.legacy_auxiliary_tables, 10);
    assert.equal(p.tables.cards[1].template_ord, 3);
    assert.equal(p.tables.cards[1].stability, p.tables.cards[0].stability);
    assert.deepEqual(await hashFile(f.sqlitePath), before);
    const db = new DatabaseSync(f.sqlitePath);
    try { db.exec('UPDATE app_settings SET again_delay_minutes=11'); } finally { db.close(); }
    const changed = await prepareLegacyImport(f);
    assert.deepEqual(changed.tables, p.tables);
    assert.notEqual(changed.sourceDigest, p.sourceDigest);
    const empty = new DatabaseSync(f.sqlitePath);
    try { empty.exec('DELETE FROM app_settings'); } finally { empty.close(); }
    assert.equal((await prepareLegacyImport(f)).againDelayMinutes, 1);
  } finally { await rm(f.root, {recursive:true,force:true}); }
});

test('unknown auxiliary columns and invalid Again settings stop migration instead of losing data', async () => {
  const f = await legacyFixture();
  try {
    addModernTables(f);
    let db = new DatabaseSync(f.sqlitePath);
    try { db.exec('UPDATE app_settings SET again_delay_minutes=0'); } finally { db.close(); }
    await assert.rejects(prepareLegacyImport(f), {code:'INVALID_LEGACY_SETTINGS'});
    db = new DatabaseSync(f.sqlitePath);
    try { db.exec('UPDATE app_settings SET again_delay_minutes=10; ALTER TABLE note_jobs ADD COLUMN future_state TEXT'); } finally { db.close(); }
    await assert.rejects(prepareLegacyImport(f), {code:'UNKNOWN_LEGACY_SCHEMA'});
  } finally { await rm(f.root, {recursive:true,force:true}); }
});

test('modern import preserves private auxiliary history, settings and typing cards without executing old jobs', {skip:!process.env.PRODUCT_IMPORT_TEST_DATABASE_URL}, async () => {
  const f = await legacyFixture(), owner = randomUUID(), other = randomUUID();
  const pool = createProductPool({...process.env, PRODUCT_DATABASE_URL:process.env.PRODUCT_IMPORT_TEST_DATABASE_URL});
  const role = 'legacy_reader_' + randomUUID().replaceAll('-','');
  let roleCreated = false, schemaReady = false;
  try {
    const records = addModernTables(f), prepared = await prepareLegacyImport(f);
    await migrateProductDatabase(pool);
    schemaReady = true;
    await pool.query('CREATE ROLE '+role+' NOLOGIN NOSUPERUSER NOBYPASSRLS'); roleCreated = true;
    await pool.query('GRANT USAGE ON SCHEMA product TO '+role);
    await pool.query('GRANT SELECT ON product.legacy_auxiliary TO '+role);
    await pool.query('GRANT EXECUTE ON FUNCTION product.request_user_id() TO '+role);
    // A late receipt failure must roll back settings and archived history too.
    await pool.query(`ALTER TABLE product.legacy_imports ADD CONSTRAINT fail_modern_receipt CHECK (user_id <> '${owner}'::uuid)`);
    await assert.rejects(importLegacyCollection(pool,prepared,owner), {code:'23514'});
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM product.legacy_auxiliary WHERE user_id=$1',[owner])).rows[0].n,0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM product.users WHERE id=$1',[owner])).rows[0].n,0);
    await pool.query('ALTER TABLE product.legacy_imports DROP CONSTRAINT fail_modern_receipt');
    assert.equal((await importLegacyCollection(pool,prepared,owner)).status,'imported');
    assert.equal((await importLegacyCollection(pool,prepared,owner)).status,'already_imported');
    assert.equal((await verifyLegacyCollection(pool,prepared,owner)).status,'verified');
    assert.equal((await pool.query('SELECT again_delay_minutes FROM product.user_settings WHERE user_id=$1',[owner])).rows[0].again_delay_minutes,10);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM product.jobs WHERE user_id=$1',[owner])).rows[0].n,0);
    const card = (await pool.query('SELECT * FROM product.cards WHERE user_id=$1 AND template_ord=3',[owner])).rows[0];
    assert.equal(card.stability,prepared.tables.cards[1].stability); assert.equal(card.reps,17);
    const client = await pool.connect();
    try {
      await client.query('BEGIN'); await client.query('SET LOCAL ROLE '+role);
      await client.query("SELECT set_config('memory_loop.user_id',$1,true)",[owner]);
      const archived=(await client.query('SELECT source_table,records FROM product.legacy_auxiliary')).rows;
      assert.deepEqual(Object.fromEntries(archived.map(row=>[row.source_table,row.records])),records);
      await client.query("SELECT set_config('memory_loop.user_id',$1,true)",[other]);
      assert.equal((await client.query('SELECT * FROM product.legacy_auxiliary')).rowCount,0);
    } finally { await client.query('ROLLBACK'); client.release(); }
    await pool.query("UPDATE product.legacy_auxiliary SET records='[]' WHERE user_id=$1 AND source_table='typing_review_receipts'",[owner]);
    await assert.rejects(verifyLegacyCollection(pool,prepared,owner), {code:'IMPORT_AUXILIARY_MISMATCH'});
    await pool.query('UPDATE product.legacy_auxiliary SET records=$2 WHERE user_id=$1 AND source_table=$3',[owner,JSON.stringify(records.typing_review_receipts),'typing_review_receipts']);
    await pool.query('UPDATE product.user_settings SET again_delay_minutes=20 WHERE user_id=$1',[owner]);
    await assert.rejects(verifyLegacyCollection(pool,prepared,owner), {code:'IMPORT_SETTINGS_MISMATCH'});
  } finally {
    if (schemaReady) {
      await pool.query('ALTER TABLE product.legacy_imports DROP CONSTRAINT IF EXISTS fail_modern_receipt');
      await pool.query('DELETE FROM product.users WHERE id=$1',[owner]);
    }
    if (roleCreated) { await pool.query('DROP OWNED BY '+role); await pool.query('DROP ROLE '+role); }
    await pool.end(); await rm(f.root,{recursive:true,force:true});
  }
});

test('timestamp comparison retains microseconds, offsets and nulls',()=>{
  assert.equal(timestampMicros('2026-10-08T02:00:00.123456+02:00'),timestampMicros('2026-10-08 00:00:00.123456+00'));
  assert.notEqual(timestampMicros('2026-10-08T00:00:00.123456Z'),timestampMicros('2026-10-08T00:00:00.123455Z'));
  assert.equal(timestampMicros(null),null);
  assert.throws(()=>timestampMicros('2026-02-30T00:00:00Z'));
  assert.throws(()=>timestampMicros('2026-10-08T00:00:00'));
});
test('database CLI errors do not expose connection credentials',()=>{
  const secret='never-print-this-password';
  const result=spawnSync(process.execPath,['--no-warnings','scripts/product-database.mjs','check'],{
    encoding:'utf8',env:{...process.env,PRODUCT_DATABASE_URL:`https://study:${secret}@db.example.org/test`},
  });
  assert.equal(result.status,1);assert.doesNotMatch(result.stderr,new RegExp(secret));
  assert.deepEqual(JSON.parse(result.stderr.trim()),{ok:false,code:'INVALID_DATABASE_CONFIG'});
});
test('preflight preserves all files and rejects traversal, symlinks and active WAL',async()=>{
  const f=await legacyFixture();
  try {
    const p=await prepareLegacyImport(f);
    assert.equal(p.media.length,3);assert.equal(p.references.length,2);
    for(const value of ['../secret','/media/%2e%2e/secret','file:///secret','a\\secret']) assert.throws(()=>localMediaPath(value));
    assert.equal(localMediaPath('https://example.org/image.png'),null);
    await symlink(join(f.mediaRoot,'photo.png'),join(f.mediaRoot,'link.png'));
    await assert.rejects(prepareLegacyImport(f),{code:'SOURCE_SYMLINK'});
    await rm(join(f.mediaRoot,'link.png'));
    await writeFile(f.sqlitePath+'-wal','active');
    await assert.rejects(prepareLegacyImport(f),{code:'SNAPSHOT_HAS_ACTIVE_WAL'});
  } finally {await rm(f.root,{recursive:true,force:true});}
});
test('unknown SQLite columns and missing referenced files stop preflight',async()=>{
  const f=await legacyFixture();
  try {
    await rm(join(f.mediaRoot,'tone.mp3'));
    await assert.rejects(prepareLegacyImport(f),{code:'MISSING_REFERENCED_MEDIA'});
    const db=new DatabaseSync(f.sqlitePath);
    try {db.exec('ALTER TABLE notes ADD COLUMN future_field TEXT');} finally {db.close();}
    await assert.rejects(prepareLegacyImport(f),{code:'UNKNOWN_LEGACY_SCHEMA'});
  } finally {await rm(f.root,{recursive:true,force:true});}
});
test('PostgreSQL import is lossless, idempotent and advances IDs beyond durable events',{skip:!process.env.PRODUCT_IMPORT_TEST_DATABASE_URL},async()=>{
  const f=await legacyFixture();
  const pool=createProductPool({...process.env,PRODUCT_DATABASE_URL:process.env.PRODUCT_IMPORT_TEST_DATABASE_URL});
  const owner=randomUUID(),other=randomUUID();
  try {
    await migrateProductDatabase(pool);
    await pool.query('INSERT INTO product.users(id) VALUES($1)',[other]);
    const p=await prepareLegacyImport(f);
    assert.equal((await importLegacyCollection(pool,p,owner)).status,'imported');
    assert.equal((await importLegacyCollection(pool,p,owner)).status,'already_imported');
    assert.equal((await verifyLegacyCollection(pool,p,owner)).status,'verified');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM product.notes WHERE user_id=$1',[other])).rows[0].n,0);
    const id=(await pool.query("INSERT INTO product.review_log(user_id,card_id,rating,reviewed_at,due_before,due_after,state_before,state_after,scheduled_days,stability,difficulty) VALUES($1,1,3,now(),now(),now(),2,2,1,1,1) RETURNING id",[owner])).rows[0].id;
    assert.equal(id,'10');
    await assert.rejects(importLegacyCollection(pool,p,owner),{code:'IMPORT_ROW_COUNT_MISMATCH'});
  } finally {await pool.query('DELETE FROM product.users WHERE id=ANY($1::uuid[])',[[owner,other]]);await pool.end();await rm(f.root,{recursive:true,force:true});}
});
test('mid-import and late receipt failures roll back data and identity restart; recovery preserves edits',{skip:!process.env.PRODUCT_IMPORT_TEST_DATABASE_URL},async()=>{
  const f=await legacyFixture();
  const pool=createProductPool({...process.env,PRODUCT_DATABASE_URL:process.env.PRODUCT_IMPORT_TEST_DATABASE_URL});
  const owner=randomUUID();
  try {
    await migrateProductDatabase(pool);
    const p=await prepareLegacyImport(f);
    const bad=structuredClone(p);bad.tables.cards[0].note_id=999;
    await assert.rejects(importLegacyCollection(pool,bad,owner),{code:'23503'});
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM product.users WHERE id=$1',[owner])).rows[0].n,0);
    const before=(await pool.query('SELECT last_value,is_called FROM product.review_log_id_seq')).rows[0];
    // Ошибка в самом конце, после вставок и RESTART: всё обязано откатиться.
    await pool.query(`ALTER TABLE product.legacy_imports ADD CONSTRAINT fail_receipt_test CHECK (user_id <> '${owner}'::uuid)`);
    await assert.rejects(importLegacyCollection(pool,p,owner),{code:'23514'});
    assert.deepEqual((await pool.query('SELECT last_value,is_called FROM product.review_log_id_seq')).rows[0],before);
    for(const table of ['users','profiles','user_settings','decks','templates','notes','cards','review_log','statistics_events','media_assets','note_media','legacy_imports']) {
      const column=table==='users'?'id':'user_id';
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM product.${table} WHERE ${column}=$1`,[owner])).rows[0].n,0);
    }
    await pool.query('ALTER TABLE product.legacy_imports DROP CONSTRAINT fail_receipt_test');
    assert.equal((await importLegacyCollection(pool,p,owner)).status,'imported');
    assert.equal((await verifyLegacyCollection(pool,p,owner)).status,'verified');
    await pool.query("UPDATE product.notes SET word='manually edited' WHERE user_id=$1",[owner]);
    await assert.rejects(importLegacyCollection(pool,p,owner),{code:'IMPORT_FIELD_MISMATCH'});
    await assert.rejects(verifyLegacyCollection(pool,p,owner),{code:'IMPORT_FIELD_MISMATCH'});
    assert.equal((await pool.query('SELECT word FROM product.notes WHERE user_id=$1',[owner])).rows[0].word,'manually edited');
  } finally {
    await pool.query('ALTER TABLE product.legacy_imports DROP CONSTRAINT IF EXISTS fail_receipt_test');
    await pool.query('DELETE FROM product.users WHERE id=$1',[owner]);await pool.end();await rm(f.root,{recursive:true,force:true});
  }
});
