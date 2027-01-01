import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync, backup } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile, readdir, rm, copyFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { initializeLocalSchema, LocalCollection, localOwner } from "../src/personal/collection";
import { PersonalClient } from "../src/personal/client";
import { PersonalJournal, JournaledDriver, type ChangeDatabase, type LibraryFiles, type LibraryBlob } from "../src/personal/durability";
import type { SqlValue } from "../src/cache/store";
import { isDeck } from "../src/product/decks";
import { isNote } from "../src/notes/types";
import { isQueue } from "../src/study/types";
import { calendarShift } from "../src/personal/schedule-rollback";
import { isReceipt } from "../src/study/review-action";

const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
test("server transfer schema matches the actual Android collection schema", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    await initializeLocalSchema({
      execAsync: async sql => { sqlite.exec(sql); },
      runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
      getFirstAsync: async <T>(sql: string, ...args: SqlValue[]) => sqlite.prepare(sql).get(...args) as T || null,
      getAllAsync: async <T>(sql: string, ...args: SqlValue[]) => sqlite.prepare(sql).all(...args) as T[],
    });
    const contract = JSON.parse(await readFile(new URL("../../../src/personal-format-schema.json", import.meta.url), "utf8"));
    const actual = sqlite.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' AND sql IS NOT NULL ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END,name").all();
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), contract.definitions);
    assert.equal(sqlite.prepare("PRAGMA application_id").get()!.application_id, contract.application_id);
    assert.equal(sqlite.prepare("PRAGMA user_version").get()!.user_version, contract.user_version);
  } finally { sqlite.close(); }
});
async function fixture() {
  let clock = "2026-11-29T12:00:00Z", rejectCheckpoint = false;
  const parent = resolve(import.meta.dirname, "../../../tmp/personal-durability-tests");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "test-")), folder = join(root, "library"), working = join(root, "working.sqlite");
  for (const name of ["commits", "snapshots", "media"]) await mkdir(join(folder, name), { recursive: true });
  let sqlite = new DatabaseSync(working), failBeforePublish = false, failAfterPublish = false, failCommit = false;
  // These fixtures test real process restart and SQLite recovery order. They
  // deliberately do not claim to emulate a physical power loss or Android SAF.
  sqlite.exec("PRAGMA synchronous=OFF");
  const db: ChangeDatabase = {
    execAsync: async sql => { if (sql === "COMMIT" && failCommit) { failCommit = false; throw Error("injected commit failure"); } sqlite.exec(sql); },
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
    getFirstAsync: async <T>(sql: string, ...args: SqlValue[]) => sqlite.prepare(sql).get(...args) as T || null,
    getAllAsync: async <T>(sql: string, ...args: SqlValue[]) => sqlite.prepare(sql).all(...args) as T[],
    createSession: async () => { const session = sqlite.createSession(); return { capture: async () => session.changeset(), close: async () => { session.close(); } }; },
    applyChangeset: async bytes => { assert.equal(sqlite.applyChangeset(bytes), true); },
    cursor: async () => { const row = sqlite.prepare("SELECT value FROM _library_private WHERE key='state'").get(); return row ? JSON.parse(String(row.value)) : null; },
    setCursor: async value => { sqlite.prepare("INSERT OR REPLACE INTO _library_private(key,value) VALUES('state',?)").run(JSON.stringify(value)); },
    hasNotes: async () => !!sqlite.prepare("SELECT id FROM notes LIMIT 1").get(),
  };
  const blob = async (kind: string, name: string): Promise<LibraryBlob> => { const bytes = await readFile(join(folder, kind, name)); return { name, sha256: digest(bytes), bytes: bytes.length }; };
  const files: LibraryFiles = {
    header: async () => { try { return JSON.parse(await readFile(join(folder, "library.json"), "utf8")); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; } },
    createHeader: async header => { await writeFile(join(folder, "library.json"), JSON.stringify(header), { flag: "wx" }); },
    list: async kind => readdir(join(folder, kind)),
    readJson: async (kind, name) => JSON.parse(await readFile(join(folder, kind, name), "utf8")),
    publishJson: async (kind, name, value) => {
      if (kind === "commits" && failBeforePublish) throw Error("injected folder failure");
      await writeFile(join(folder, kind, name), JSON.stringify(value), { flag: "wx" });
      if (kind === "commits" && failAfterPublish) { failAfterPublish = false; throw Error("injected lost confirmation"); }
    },
    publishChanges: async (name, bytes) => { await writeFile(join(folder, "commits", name), bytes, { flag: "wx" }); return blob("commits", name); },
    readChanges: async expected => { const bytes = await readFile(join(folder, "commits", expected.name)); assert.equal(bytes.length, expected.bytes); assert.equal(digest(bytes), expected.sha256); return bytes; },
    saveDatabase: async name => { await backup(sqlite, join(folder, "snapshots", name)); return blob("snapshots", name); },
    verifyDatabase: async expected => { if (rejectCheckpoint) return false; try { const actual = await blob("snapshots", expected.name); return actual.sha256 === expected.sha256 && actual.bytes === expected.bytes; } catch { return false; } },
    restoreDatabase: async expected => {
      assert.equal(await files.verifyDatabase(expected), true);
      sqlite.close();
      for (const suffix of ["", "-wal", "-shm"]) await rm(working + suffix, { force: true });
      await copyFile(join(folder, "snapshots", expected.name), working);
      sqlite = new DatabaseSync(working); sqlite.exec("PRAGMA synchronous=OFF");
    },
    verifyMedia: async () => {
      for (const row of sqlite.prepare("SELECT * FROM media").all()) {
        const bytes = await readFile(join(folder, "media", String(row.file_name)));
        assert.equal(digest(bytes), row.sha256); assert.equal(bytes.length, row.byte_size);
      }
    },
    migratePrivateMedia: async () => {},
    remove: async (kind, names) => { for (const name of names) await rm(join(folder, kind, name)); },
    hashText: async text => digest(text), uuid: randomUUID,
  };
  async function open() {
    await initializeLocalSchema(db);
    const journal = new PersonalJournal(db, files); await journal.open();
    const api = new PersonalClient(new LocalCollection(new JournaledDriver(db, journal), {
      write: async (id, bytes) => { const name = id + ".bin"; await writeFile(join(folder, "media", name), bytes); return { file_name: name, sha256: digest(bytes), byte_size: bytes.length }; },
      read: async id => new Uint8Array(await readFile(join(folder, "media", id + ".bin"))),
    }, () => new Date(clock)));
    return api;
  }
  return {
    open, folder, db, files, sql: () => sqlite, setTime: (value: string) => { clock = value; },
    refuseBackup: (value: boolean) => { rejectCheckpoint = value; },
    failPublish: (value: boolean) => { failBeforePublish = value; },
    loseConfirmation: () => { failAfterPublish = true; },
    failCommitOnce: () => { failCommit = true; },
    reinstall: async () => { sqlite.close(); for (const suffix of ["", "-wal", "-shm"]) await rm(working + suffix, { force: true }); sqlite = new DatabaseSync(working); return open(); },
    close: async () => { sqlite.close(); await rm(root, { recursive: true, force: true }); },
  };
}
const createDeck = (api: PersonalClient, name: string, key = randomUUID()) => api.request(localOwner, "/decks", isDeck, { method: "POST", path: "/decks", key, body: { path: name, daily_new_limit: 20 } });

test("selected-folder recovery preserves grading, media and image flags without duplicate files", async () => {
  const f = await fixture();
  try {
    let api = await f.open(); const deck = await createDeck(api, "English");
    const assetId = randomUUID(), bytes = new Uint8Array([137, 80, 78, 71]);
    const asset = await api.request(localOwner, "/media", (v): v is { id: string; mime_type: string } => !!v && typeof (v as any).id === "string",
      { key: assetId, method: "POST", path: "/media" }, { upload: bytes, uploadMime: "image/png" });
    await api.request(localOwner, "/notes", isNote, { method: "POST", path: "/notes", key: randomUUID(), body: {
      deck_id: deck.id, note_type: "english_context", fields: { word: "glow", sentence: "The stars glow at night.", meaning_ru: "светиться" }, media: [{ id: asset.id, kind: "image", field: "image" }],
    } });
    const q = await api.request(localOwner, "/study/next", isQueue), card = q.card!, key = randomUUID();
    // A failed folder write must not leave a private-only flag. A lost
    // confirmation is recovered by reading the journal before the next list.
    f.failPublish(true);
    await assert.rejects(api.collection.setImageMark(card.note_id, assetId, true));
    f.failPublish(false);
    assert.deepEqual(await api.collection.imageReplacements(), []);
    f.loseConfirmation();
    await assert.rejects(api.collection.setImageMark(card.note_id, assetId, true));
    assert.equal((await api.collection.imageReplacements())[0].assetId, assetId);
    const action = { review_id: key, card_id: card.id, expected_version: card.version, expected_note_version: card.note_version, rating: 1,
      ...(card.template_key === "english_typing" ? { typing: { give_up: true, answer: "" } } : {}) };
    const receipt = await api.request(localOwner, "/reviews", isReceipt, { method: "POST", path: "/reviews", key, body: action });
    api = await f.reinstall();
    const restored = await api.request(localOwner, "/reviews/" + key, isReceipt);
    assert.equal((await api.collection.imageMark(card.id, assetId))?.marked, true);
    await api.collection.setImageMark(card.note_id, assetId, false);
    api = await f.reinstall();
    assert.deepEqual(await api.collection.imageReplacements(), []);
    assert.equal(restored.due, receipt.due); assert.equal(restored.card_version, receipt.card_version);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n, 1);
    assert.deepEqual(await api.download(localOwner, { asset_id: asset.id, mime_type: asset.mime_type }), bytes);
    assert.deepEqual(await readdir(join(f.folder, "media")), [asset.id + ".bin"]);
  } finally { await f.close(); }
});

test("undo recovers through lost folder confirmation and reinstall without duplicating media", async () => {
  const f=await fixture();
  try {
    let api=await f.open();
    const deck=await createDeck(api,"English");
    const scope={deck_id:deck.id, include_children:true};
    const bytes=new Uint8Array([137,80,78,71]), media=randomUUID();
    await api.request(localOwner,"/media",(v):v is {id:string}=>!!v,
      {method:"POST",key:media,path:"/media"},{upload:bytes,uploadMime:"image/png"});
    await api.request(localOwner,"/notes",isNote,{method:"POST",path:"/notes",key:randomUUID(),body:{
      deck_id:deck.id,note_type:"english_context",fields:{word:"glow",sentence:"The stars glow at night."},
      media:[{id:media,kind:"image",field:"image"}],
    }});
    const q=await api.request(localOwner,"/study/next?deck_id="+deck.id,isQueue);
    const card=q.card!, id=randomUUID();
    const original=f.sql().prepare("SELECT state,due,memory FROM cards WHERE id=?").get(card.id);
    const action={review_id:id,card_id:card.id,expected_version:card.version,expected_note_version:card.note_version,rating:4,
      ...(card.template_key==="english_typing"?{typing:{answer:card.presentation.typing!.answer,give_up:false}}:{})};
    await api.request(localOwner,"/reviews",isReceipt,{method:"POST",key:id,path:"/reviews",body:action});
    api=await f.reinstall();
    assert.equal((await api.request(localOwner,"/study/next?deck_id="+deck.id,isQueue)).undo_review_id,id);
    f.failPublish(true);
    await assert.rejects(api.collection.undoReview(scope,id));
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
    f.failPublish(false);f.loseConfirmation();
    await assert.rejects(api.collection.undoReview(scope,id));
    // The folder contains the commit already. The next operation replays
    // it and returns the exact restored template, without a second undo.
    const undone=await api.collection.undoReview(scope,id);
    assert.equal(undone.card?.id,card.id);
    assert.equal(undone.card?.version,card.version+2);
    api=await f.reinstall();
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    assert.deepEqual(f.sql().prepare("SELECT state,due,memory FROM cards WHERE id=?").get(card.id),original);
    assert.equal((await api.request(localOwner,"/study/next?deck_id="+deck.id,isQueue)).undo_review_id,undefined);
    assert.deepEqual(await api.download(localOwner,{asset_id:media,mime_type:"image/png"}),bytes);
    assert.deepEqual(await readdir(join(f.folder,"media")),[media+".bin"]);
  } finally { await f.close(); }
});

test("unavailable external folder rolls back the mutation; an uncertain published receipt replays once", async () => {
  const f = await fixture();
  try {
    const api = await f.open(); f.failPublish(true);
    await assert.rejects(createDeck(api, "failed")); assert.equal(f.sql().prepare("SELECT count(*) n FROM decks").get()!.n, 0);
    f.failPublish(false); f.loseConfirmation(); const key = randomUUID();
    await assert.rejects(createDeck(api, "once", key));
    assert.equal(f.sql().prepare("SELECT count(*) n FROM decks").get()!.n, 0);
    const replay = await createDeck(api, "once", key);
    assert.equal(replay.path, "once"); assert.equal(f.sql().prepare("SELECT count(*) n FROM decks").get()!.n, 1);
    f.failCommitOnce(); const another = randomUUID();
    await assert.rejects(createDeck(api, "commit", another));
    await createDeck(api, "commit", another); assert.equal(f.sql().prepare("SELECT count(*) n FROM decks").get()!.n, 2);
  } finally { await f.close(); }
});

test("bounded metadata checkpoints recover through a damaged newest snapshot without copying media", async () => {
  const f = await fixture();
  try {
    let api = await f.open();
    for (let i = 0; i < 205; i++) await createDeck(api, "deck-" + i);
    api = await f.reinstall();
    for (let i = 205; i < 300; i++) await createDeck(api, "deck-" + i);
    const checkpoints = (await readdir(join(f.folder, "snapshots"))).filter(n => n.endsWith(".json")).sort();
    assert.equal(checkpoints.length, 2);
    const newest = JSON.parse(await readFile(join(f.folder, "snapshots", checkpoints.at(-1)!), "utf8"));
    await writeFile(join(f.folder, "snapshots", newest.database.name), "damaged");
    api = await f.reinstall();
    assert.equal(f.sql().prepare("SELECT count(*) n FROM decks").get()!.n, 300);
    const records = (await readdir(join(f.folder, "commits"))).filter(n => n.endsWith(".json"));
    assert.ok(records.length <= 200); assert.equal((await readdir(join(f.folder, "media"))).length, 0);
  } finally { await f.close(); }
});

test("a durable answer and the next transaction do not wait for retired file deletion", {timeout: 15000}, async () => {
  const f = await fixture();
  let release!: () => void, started!: () => void, finished!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const cleaning = new Promise<void>(resolve => { started = resolve; });
  const done = new Promise<void>(resolve => { finished = resolve; });
  try {
    await initializeLocalSchema(f.db);
    const journal = new PersonalJournal(f.db, f.files);
    await journal.open();
    const remove = f.files.remove;
    // Hold the first sweep that retires actual records, as a slow device would.
    f.files.remove = async (kind, names) => {
      if (kind === "commits" && names.length) {
        started(); await held; await remove(kind, names); finished();
      } else await remove(kind, names);
    };
    const driver = new JournaledDriver(f.db, journal, true);
    const write = (id: number) => driver.runAsync("INSERT INTO metadata VALUES(?,?)", "grade-" + id, String(id));
    for (let i = 1; i <= 200; ++i) await write(i);
    await cleaning;
    assert.equal((await f.db.cursor())?.sequence, 200);
    await write(201);
    assert.equal((await f.db.cursor())?.sequence, 201);
    release(); await done;
    await f.reinstall();
    assert.equal(f.sql().prepare("SELECT COUNT(*) AS n FROM metadata WHERE key LIKE 'grade-%'").get()?.n, 201);
  } finally { release(); await f.close(); }
});

// Exercise real journal files. A short learning step makes both the clock
// time and the number of full missed days observable after folder recovery.
const noPending = async () => false;
async function missedDays(f: Awaited<ReturnType<typeof fixture>>) {
  const api = await f.open();
  await createDeck(api,"English");
  const deck = await createDeck(api, "English::Words");
  const scope = {deck_id:deck.id,include_children:true};
  await api.request(localOwner, "/notes", isNote, { method:"POST", path:"/notes", key:randomUUID(), body:{
    deck_id:deck.id,note_type:"english_context",fields:{word:"glow",sentence:"The stars glow at night.",meaning_ru:"светиться"},media:[],
  }});
  const card = (await api.startStudy(localOwner,scope)).card!, key = randomUUID();
  await api.request(localOwner,"/reviews",isReceipt,{method:"POST",path:"/reviews",key,body:{
    review_id:key,card_id:card.id,expected_version:card.version,expected_note_version:card.note_version,rating:1,
    ...(card.template_key==="english_typing" ? {typing:{give_up:true,answer:""}} : {}),
  }});
  f.setTime("2026-11-30T12:00:00Z");
  assert.deepEqual(await api.collection.rollbackPreview(noPending),{status:"current"});
  f.setTime("2026-12-03T12:00:00Z");
  const plan = await api.collection.rollbackPreview(noPending);
  assert.ok(plan.status==="ready");
  assert.equal(plan.days,3); assert.equal(plan.from,"2026-11-30");
  assert.equal(plan.groups[0].name,"English");
  return {api,scope,plan};
}

test("rollback covers only missed days, preserves real answers, survives retry and folder recovery",async()=>{
  const f=await fixture();
  try {
    const {api,plan}=await missedDays(f);
    const events=()=>f.sql().prepare("SELECT * FROM events").all();
    const cards=()=>f.sql().prepare("SELECT * FROM cards WHERE state=0 ORDER BY id").all();
    const studied=()=>f.sql().prepare("SELECT * FROM cards WHERE state<>0").get()!;
    const before=studied(),newCards=cards(),history=events();
    const head=(await f.db.cursor())!;
    const apply=()=>api.collection.rollbackSchedule(plan.token,noPending);
    assert.deepEqual(await api.collection.rollbackSchedule(plan.token,async()=>true),{status:"pending"});
    assert.deepEqual(await api.collection.rollbackSchedule("old",noPending),{status:"changed"});
    assert.deepEqual(await f.db.cursor(),head);
    const both=await Promise.all([apply(),apply()]);
    assert.deepEqual(both,[{status:"done"},{status:"done"}]);
    assert.equal((await f.db.cursor())!.sequence,head.sequence+1);
    const saved=(await readdir(join(f.folder,"snapshots"))).filter(x=>x.endsWith(".json")).sort().at(-1)!;
    const backup=JSON.parse(await readFile(join(f.folder,"snapshots",saved),"utf8"));
    assert.deepEqual(backup.cursor,head);
    const check=new DatabaseSync(join(f.folder,"snapshots",backup.database.name),{readOnly:true});
    try {assert.deepEqual(check.prepare("SELECT * FROM cards WHERE state<>0").get(),before);} finally {check.close();}
    const after=studied(),a=JSON.parse(String(before.memory)),b=JSON.parse(String(after.memory));
    assert.equal(after.due,b.due);
    for(const k of ["last_review","due"])assert.equal(Date.parse(b[k])-Date.parse(a[k]),3*86400000);
    assert.deepEqual({...b,last_review:a.last_review,due:a.due},a);
    assert.deepEqual(cards(),newCards);assert.deepEqual(events(),history);
    const reopened=await f.reinstall();
    assert.deepEqual(studied(),after);assert.deepEqual(events(),history);
    assert.deepEqual(await reopened.collection.rollbackPreview(noPending),{status:"done"});
    f.setTime("2026-12-04T08:00:00Z");
    const next=await reopened.collection.rollbackPreview(noPending);
    assert.ok(next.status==="ready");assert.equal(next.days,1);
  }finally{await f.close();}
});

test("rollback is locked after the first question, even without a grade or after restart",async()=>{
  const f=await fixture();
  try {
    const {api,plan,scope}=await missedDays(f);
    await api.request(localOwner,"/study/next",isQueue);
    assert.equal((await api.collection.rollbackPreview(noPending)).status,"ready");
    f.setTime("2026-12-04T00:00:00Z");
    assert.equal((await api.collection.rollbackSchedule(plan.token,noPending)).status,"changed");
    assert.ok((await api.startStudy(localOwner,scope)).card);
    assert.equal((await api.collection.rollbackSchedule(plan.token,noPending)).status,"started");
    assert.equal((await (await f.reinstall()).collection.rollbackPreview(noPending)).status,"started");
  }finally{await f.close();}
});

test("rollback stops on checkpoint failure and recovers a lost confirmation once",async()=>{
  const f=await fixture();
  try {
    const {api,plan}=await missedDays(f);
    const apply=()=>api.collection.rollbackSchedule(plan.token,noPending);
    const head=(await f.db.cursor())!;
    f.refuseBackup(true);
    await assert.rejects(apply(),/ROLLBACK_BACKUP_DAMAGED/);
    assert.deepEqual(await f.db.cursor(),head);
    f.refuseBackup(false);
    f.failPublish(true);
    await assert.rejects(apply());
    assert.deepEqual(await f.db.cursor(),head);
    f.failPublish(false);
    f.loseConfirmation();
    await assert.rejects(apply());
    assert.deepEqual(await apply(),{status:"done"});
    assert.equal((await f.db.cursor())!.sequence,head.sequence+1);
  }finally{await f.close();}
});

test("rollback calendar handles London clock changes, the year boundary and a leap day",()=>{
  const day=calendarShift("Europe/London",1);
  assert.equal(day("2027-03-28T00:00:00Z"),"2027-03-28T23:00:00.000Z");
  assert.equal(day("2027-10-30T23:00:00Z"),"2027-11-01T00:00:00.000Z");
  assert.equal(day("2026-12-31T00:00:00Z"),"2027-01-01T00:00:00.000Z");
  assert.equal(day("2028-02-28T00:00:00Z"),"2028-02-29T00:00:00.000Z");
});
