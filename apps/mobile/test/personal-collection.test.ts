import { hintCount } from "../src/personal/active-cards";
import { initialScore, scoreAfter } from "../src/personal/automaticity";
import { blankTarget, selectSenses } from "../src/personal/meanings";
import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LocalCollection, localOwner } from "../src/personal/collection";
import { PersonalClient } from "../src/personal/client";
import { StudyController } from "../src/study/controller";
import { editorDraft } from "../src/notes/draft";
import { studyChanges, studyRendering } from "../src/study/card-edit";
import { memoryPendingStore } from "../src/study/review-action";
import { isDeck, type Deck } from "../src/product/decks";
import { isNote, isCardPage, type Note } from "../src/notes/types";
import { isQueue, type StudyQueue } from "../src/study/types";
import { isReceipt, type ReviewBody } from "../src/study/review-action";
import { isProfile } from "../src/auth/session-api";
import { isPresentation } from "../src/cards/validate";
import type { SqlDriver, SqlValue } from "../src/cache/store";
import { reviewPlan, reviewOptions } from "../src/personal/automaticity";
import { dateKey, nextDay, ratings, schedule, freshMemory } from "../src/personal/scheduler";
import { localPresentation } from "../src/personal/presentation";
import { preparePersonalSuggestion } from "../src/personal/ai-assistant";
import { syntheticPersonalProvider } from "./fixtures/personal-ai-provider";
import { emptyDraft, createFields } from "../src/notes/draft";
import { personalQuality } from "../src/personal/ai-quality";
import { isStatistics, type Statistics } from "../src/statistics/types";
import { decodeIllustration, generatePersonalIllustration } from "../src/personal/image-generation";
import { startCreation, prepareCreation } from "../src/personal/card-creation";
import { pronunciationWave } from "../src/personal/pronunciation-wave";

// Use real SQLite and actual files, not a mocked database. All test data is
// synthetic and stays under the project's ignored tmp directory.
const directory = new URL("../../../tmp/personal-tests/", import.meta.url);
mkdirSync(directory, { recursive: true });
function fixture() {
  const path = fileURLToPath(new URL(randomUUID() + ".sqlite", directory));
  let database: DatabaseSync;
  let now = new Date("2026-11-27T12:00:00Z");
  const blobs = new Map<string, Uint8Array>();
  const open = () => {
    database = new DatabaseSync(path);
    // Transaction and reopen behavior are real; power-loss durability is not
    // simulated. Disabling test-only fsync keeps synthetic fixtures inexpensive.
    database.exec("PRAGMA synchronous=OFF");
    const db: SqlDriver = {
      execAsync: async s => { database.exec(s); },
      runAsync: async (s, ...v) => database.prepare(s).run(...v),
      getFirstAsync: async <T>(s: string, ...v: SqlValue[]) => database.prepare(s).get(...v) as T || null,
      getAllAsync: async <T>(s: string, ...v: SqlValue[]) => database.prepare(s).all(...v) as T[],
    };
    return new PersonalClient(new LocalCollection(db, { write: async (id, bytes) => { blobs.set(id, bytes); }, read: async id => { assert.ok(blobs.has(id)); return blobs.get(id)!; } }, () => now));
  };
  return { open, now: () => now, setNow: (date: string) => { now = new Date(date); }, reopen: () => { database.close(); return open(); }, close: () => { database.close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true }); }, sql: () => database };
}
const write = <T>(api: PersonalClient, method: "POST" | "PATCH" | "DELETE", path: string, validate: (v: unknown) => v is T, body?: unknown, key: string = randomUUID()) => api.request(localOwner, path, validate, { method, path, body, key });
const deck = (api: PersonalClient, path = "English", n = 20) => write(api, "POST", "/decks", isDeck, { path, daily_new_limit: n });
const note = (api: PersonalClient, d: Deck, word = "glow") => write(api, "POST", "/notes", isNote, { deck_id: d.id, note_type: "english_context", fields: { word, sentence: `The stars ${word} at night.`, meaning_en: "To give a steady light", meaning_ru: "Светиться", HintEN: "To give light", transcription: "/ɡləʊ/" } });
const queue = (api: PersonalClient, d: Deck) => api.request(localOwner, `/study/next?deck_id=${d.id}&include_children=true`, isQueue);
const body = (q: StudyQueue, rating: 1 | 3 | 4 = 4): ReviewBody => ({ review_id: randomUUID(), card_id: q.card!.id, expected_version: q.card!.version, expected_note_version: q.card!.note_version, rating, ...(q.card!.template_key === "english_typing" ? { typing: { answer: q.card!.presentation.typing!.answer, give_up: false } } : {}) });

test("saved illustration styles survive reopen, stay bounded and preserve all study and media rows", async () => {
  const f=fixture(), api=f.open(), originalFetch=globalThis.fetch;
  try {
    const d=await deck(api);await note(api,d);
    const tables=["decks","notes","cards","events","receipts","media"];
    const before=tables.map(table=>f.sql().prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
    // Any accidental provider call fails the test. These are real metadata
    // transactions against SQLite, not mocked preference storage.
    globalThis.fetch=async()=>{throw Error("Style selection must stay offline");};
    assert.deepEqual(await api.collection.saveIllustrationStyle("  Naruto anime  "),["Naruto anime"]);
    await Promise.all(Array.from({length:10},(_,i)=>api.collection.saveIllustrationStyle(`Style ${i}`)));
    const selected=await api.collection.saveIllustrationStyle("Style 5");
    assert.equal(selected.length,8);assert.equal(selected[0],"Style 5");assert.equal(new Set(selected).size,8);
    assert.deepEqual(await api.collection.saveIllustrationStyle(" Style 5 "),selected);
    assert.deepEqual(tables.map(table=>f.sql().prepare(`SELECT * FROM ${table} ORDER BY 1`).all()),before);
    const reopened=f.reopen(), preferences=await reopened.collection.illustrationPreferences();
    assert.equal(preferences.style,"Style 5");assert.deepEqual(preferences.styles,selected);
  } finally {globalThis.fetch=originalFetch;f.close();}
});

test("single-style collections remain compatible and the selected style overrides older image provenance",async()=>{
  const f=fixture(),api=f.open();
  try {
    await api.collection.open();
    f.sql().prepare("INSERT INTO metadata(key,value) VALUES('personal-image-style',?)").run("Naruto anime");
    const asset=randomUUID();
    f.sql().prepare("INSERT INTO media(id,mime,provenance) VALUES(?,?,?)").run(asset,"image/png",JSON.stringify({style:"Old watercolor"}));
    const preferences=await api.collection.illustrationPreferences(asset);
    assert.equal(preferences.style,"Naruto anime");assert.deepEqual(preferences.styles,["Naruto anime"]);
    assert.equal(preferences.mime,"image/png");
    await api.collection.saveIllustrationStyle("Ink drawing");
    assert.deepEqual((await api.collection.illustrationPreferences(asset)).styles,["Ink drawing","Naruto anime"]);
  } finally {f.close();}
});

test("a failed style transaction rolls back both preference records and does not poison the queue",async()=>{
  const f=fixture(),api=f.open();
  try {
    await api.collection.saveIllustrationStyle("Naruto anime");
    for(const invalid of [" ","x".repeat(4001)]) await assert.rejects(api.collection.saveIllustrationStyle(invalid));
    f.sql().exec("CREATE TRIGGER fail_style BEFORE INSERT ON metadata WHEN NEW.key='personal-image-styles' BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END;");
    await assert.rejects(api.collection.saveIllustrationStyle("Watercolor"));
    assert.deepEqual((await api.collection.illustrationPreferences()).styles,["Naruto anime"]);
    f.sql().exec("DROP TRIGGER fail_style");
    assert.deepEqual(await api.collection.saveIllustrationStyle("Ink drawing"),["Ink drawing","Naruto anime"]);
  } finally {f.close();}
});

test("reviewed Personal suggestions bind fields and deck, preserve markup, and save idempotently without credentials", async () => {
  const f = fixture(), api = f.open(), originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ query: { pages: [{ missing: true }] } });
  try {
    const d = await deck(api), other = await deck(api, "Other");
    const mock = syntheticPersonalProvider();
    const suggestion = await preparePersonalSuggestion({ id: randomUUID(), deck_id: d.id,
      draft: { ...emptyDraft(), word: "glow", sentence: "The stars glow at night." } },
      { apiKey: "sk-synthetic-personal-test-only", fetch: mock.provider });
    await api.collection.storeReviewedSuggestion(suggestion);
    const payload = { deck_id: d.id, note_type: "english_context", fields: createFields(suggestion.fields), suggestion_job_id: suggestion.id };
    await assert.rejects(write(api, "POST", "/notes", isNote, { ...payload, fields: { ...payload.fields, meaning_en: "Unreviewed change" } }), (e: any) => e.code === "STALE_VERSION");
    await assert.rejects(write(api, "POST", "/notes", isNote, { ...payload, deck_id: other.id }), (e: any) => e.code === "STALE_VERSION");
    await assert.rejects(write(api, "POST", "/notes", isNote, { ...payload, suggestion_job_id: randomUUID() }), (e: any) => e.code === "STALE_VERSION");
    assert.equal(f.sql().prepare("SELECT count(*) n FROM notes").get()!.n, 0);
    const key = randomUUID(), n = await write(api, "POST", "/notes", isNote, payload, key);
    assert.equal((await write(api, "POST", "/notes", isNote, payload, key)).id, n.id);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM notes").get()!.n, 1);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM cards").get()!.n, 2);
    assert.match(n.fields.sentence, /<b>glow<\/b>/);
    const row = f.sql().prepare("SELECT fields,rendering FROM notes WHERE id=?").get(Number(n.id))!;
    const rendering = JSON.parse(String(row.rendering));
    personalQuality.assertReviewedVocabulary({ ...n.fields, fields_json: rendering._source_fields_json });
    assert.equal(f.sql().prepare("SELECT count(*) n FROM metadata WHERE key LIKE 'personal-ai:%'").get()!.n, 0);
    const snapshot = JSON.stringify(f.sql().prepare("SELECT * FROM metadata").all()) + JSON.stringify(row);
    assert.doesNotMatch(snapshot, /sk-synthetic|apiKey|Authorization/);
    await assert.rejects(write(api, "POST", "/notes", isNote, payload), (e: any) => e.code === "STALE_VERSION");
  } finally { globalThis.fetch = originalFetch; f.close(); }
});

test("local decks, notes, settings, both active templates and media survive reopening SQLite", async () => {
  const f = fixture(); let api = f.open();
  try {
    const d = await deck(api), n = await note(api, d);
    const p = await api.request(localOwner, "/me", isProfile);
    await write(api, "PATCH", "/me", isProfile, { expected_version: p.version, display_name: "Local learner", request_retention: 0.925 });
    const cards = await api.request(localOwner, `/notes/${n.id}/cards`, isCardPage);
    assert.equal(cards.items.length, 2);
    for (const c of cards.items) assert.ok(isPresentation(await api.request(localOwner, `/cards/${c.id}/presentation`, isPresentation)));
    const key = randomUUID(), bytes = new Uint8Array([137, 80, 78, 71]);
    const isAsset = (v: unknown): v is { id: string; mime_type: string } => !!v && typeof (v as any).id === "string";
    const asset = await api.request(localOwner, "/media", isAsset, { method: "POST", path: "/media", key }, { upload: bytes, uploadMime: "image/png" });
    api = f.reopen();
    assert.equal((await api.request(localOwner, "/me", isProfile)).display_name, "Local learner");
    assert.equal((await api.request(localOwner, `/notes/${n.id}`, isNote)).fields.word, "glow");
    assert.deepEqual(await api.download(localOwner, { asset_id: asset.id, mime_type: asset.mime_type }), bytes);
    assert.equal((await queue(api, d)).counters.new, 2);
  } finally { f.close(); }
});

test("grading atomically preserves history and receipts across restart; retries never grade twice", async () => {
  const f = fixture(); let api = f.open();
  try {
    const d = await deck(api); await note(api, d);
    const q = await queue(api, d), action = body(q), path = `/reviews?next=true&deck_id=${d.id}&include_children=true`;
    const r = await write(api, "POST", path, isReceipt, action, action.review_id);
    assert.equal(r.card_version, action.expected_version + 1);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n, 1);
    api = f.reopen();
    const replay = await write(api, "POST", path, isReceipt, action, action.review_id);
    assert.equal(replay.replayed, true); assert.equal(replay.due, r.due);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n, 1);
    const recovered = await api.request(localOwner, "/reviews/" + action.review_id, isReceipt);
    assert.equal(recovered.card_version, r.card_version);
    await assert.rejects(write(api, "POST", path, isReceipt, { ...action, rating: 1 }, action.review_id), /IDEMPOTENCY_CONFLICT/);
    const stale = { ...action, review_id: randomUUID() };
    await assert.rejects(write(api, "POST", "/reviews", isReceipt, stale, stale.review_id), /STALE_VERSION/);
  } finally { f.close(); }
});

// A real local queue with only one eligible template per word makes both
// typing and ordinary transitions deterministic, despite random new cards.
async function studyPair(api: PersonalClient, sql: DatabaseSync, firstOrd = 1) {
  const d = await deck(api);
  const first = await note(api,d), second = await note(api,d,"shine");
  sql.prepare("UPDATE cards SET due='2027-01-01T00:00:00.000Z' WHERE ord<>?").run(firstOrd);
  const firstCard = String(sql.prepare("SELECT id FROM cards WHERE note_id=? AND ord=?").get(first.id,firstOrd)!.id);
  sql.prepare("UPDATE cards SET state=2 WHERE id=?").run(firstCard);
  const store = memoryPendingStore(), scope = { deck_id: d.id, include_children: true };
  const controller = new StudyController(localOwner, scope, api, store, randomUUID);
  return { controller, store, scope, firstCard, second };
}

// Keep the review request blocked until assertions prove that the next
// question is visible. A timing threshold alone would be flaky on slow CI.
function pauseReview(api: PersonalClient) {
  let resume!: () => void, ready!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  const started = new Promise<void>(resolve => { ready = resolve; });
  const original = api.collection.request.bind(api.collection);
  api.collection.request = async (path, intent, upload) => {
    if (intent && path.startsWith("/reviews")) { ready(); await blocked; }
    return original(path, intent, upload);
  };
  return { resume, started };
}

test("Personal advances before the review write and keeps a revealed next card on confirmation", async () => {
  const f=fixture(), api=f.open();
  try {
    const {controller:c, store, firstCard, second} = await studyPair(api,f.sql());
    const hold = pauseReview(api);
    await c.start();
    await api.collection.open(); // Drain the earlier queued preparation.
    assert.equal(c.snapshot().queue?.card?.id,firstCard);
    assert.equal(c.snapshot().prepared?.card?.note_id,second.id);
    const seen: string[] = [];
    c.reveal();
    const unsubscribe = c.subscribe(s => seen.push(s.status));
    const saved = c.grade(3);
    assert.equal(c.snapshot().queue?.card?.note_id,second.id);
    assert.equal(c.snapshot().status,"front");
    c.beginEdit();
    assert.ok(!c.snapshot().editing, "A previous grade is still pending");
    assert.deepEqual(c.snapshot().queue?.counters,{ new:1, learn:0, due:0 });
    await hold.started;
    const pending = await store.read(localOwner);
    assert.equal(pending?.body.card_id, firstCard);
    assert.equal(c.snapshot().answered,0);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    c.reveal(); await c.grade(4);
    assert.equal((await store.read(localOwner))?.body.review_id,pending?.body.review_id);
    hold.resume(); await saved;
    assert.equal(c.snapshot().status,"back");
    assert.equal(c.snapshot().answered,1);
    assert.equal(c.snapshot().pending,null);
    assert.equal(await store.read(localOwner),null);
    assert.ok(!seen.includes("loading") && !seen.includes("saving"));
    unsubscribe();
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
    await c.grade(4);
    assert.equal(c.snapshot().status,"complete");
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,2);
    c.stop();
  } finally { f.close(); }
});

test("Personal typing preserves the solution until Continue on success and give-up", async () => {
  for (const giveUp of [false,true]) {
    const f=fixture(), api=f.open();
    try {
      const {controller:c, firstCard, second} = await studyPair(api,f.sql(),3);
      const hold = pauseReview(api);
      await c.start(); await api.collection.open();
      const answer = c.snapshot().queue!.card!.presentation.typing!.answer;
      const saved = c.gradeTyping(giveUp ? "" : answer,giveUp);
      {
        assert.equal(c.snapshot().status,"answered");
        assert.equal(c.snapshot().revealedAnswer?.card_id,firstCard);
        await c.load();
      }
      assert.equal(c.snapshot().queue?.card?.note_id,second.id);
      assert.equal(c.snapshot().status,"front");
      await hold.started; hold.resume(); await saved;
      assert.equal(c.snapshot().queue?.card?.note_id,second.id);
      assert.equal(c.snapshot().status,"front");
      assert.equal(c.snapshot().answered,1);
      c.stop(); await api.collection.open();
    } finally { f.close(); }
  }
});

test("preparation respects siblings, per-deck limits and scope without recording an answer", async () => {
  const f=fixture(), api=f.open();
  try {
    const parent=await deck(api), a=await deck(api,"English::A",1), b=await deck(api,"English::B",2);
    await note(api,a); await note(api,a,"shine"); const outside=await note(api,b,"spark");
    const q=await queue(api,a), card=q.card!;
    const scope={deck_id:parent.id,include_children:true};
    assert.equal(await api.prepareNext(localOwner,{...scope,deck_id:a.id},card),null);
    assert.equal(await api.prepareNext(localOwner,{...scope,include_children:false},card),null);
    const next=await api.prepareNext(localOwner,scope,card);
    assert.equal(next?.card?.note_id,outside.id);
    assert.equal(next?.counters.new,2);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    const action=body(q);
    await write(api,"POST","/reviews",isReceipt,action,action.review_id);
    assert.deepEqual(next?.counters,(await queue(api,parent)).counters);
    assert.equal(await api.prepareNext(localOwner,scope,card),null);
  } finally { f.close(); }
});

test("a failed background write restores the original pending action and a retry grades it once", async () => {
  const f=fixture(), api=f.open();
  try {
    const {controller:c,store,firstCard,second}=await studyPair(api,f.sql());
    await c.start(); await api.collection.open();
    f.sql().exec("CREATE TRIGGER block_event BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'write error'); END;");
    c.reveal(); const task=c.grade(4);
    assert.equal(c.snapshot().queue?.card?.note_id,second.id);
    await task;
    assert.equal(c.snapshot().status,"uncertain");
    assert.equal(c.snapshot().queue?.card?.id,firstCard);
    const id=(await store.read(localOwner))!.body.review_id;
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    f.sql().exec("DROP TRIGGER block_event");
    await c.send();
    assert.equal(c.snapshot().queue?.card?.note_id,second.id);
    assert.equal(f.sql().prepare("SELECT id FROM events").get()!.id,id);
    assert.equal(c.snapshot().answered,1);
    c.stop(); await api.collection.open();
  } finally { f.close(); }
});

test("a stale preview is discarded at midnight and preparation errors never cancel a grade", async () => {
  for(const midnight of [true,false]){
    const f=fixture(),api=f.open();
    try {
      const {controller:c}=await studyPair(api,f.sql());
      if(!midnight)api.prepareNext=async()=>{throw Error("preview unavailable");};
      await c.start();await api.collection.open();
      if(midnight){assert.ok(c.snapshot().prepared);f.setNow("2026-11-28T00:00:01Z");}
      else assert.equal(c.snapshot().prepared,null);
      c.reveal();const save=c.grade(3);
      assert.equal(c.snapshot().status,"saving");
      await save;
      assert.equal(c.snapshot().answered,1);
      assert.equal(c.snapshot().queue?.study_date,midnight?"2026-11-28":"2026-11-27");
      c.stop();await api.collection.open();
    } finally {f.close();}
  }
});

test("an answer prepared late can appear during saving, and a lost confirmation recovers once", async () => {
  const f=fixture(),api=f.open();
  try {
    const {controller:c,store,scope,firstCard,second}=await studyPair(api,f.sql());
    const prepare=api.prepareNext.bind(api);
    let unblock!:()=>void;
    const delay=new Promise<void>(resolve=>{unblock=resolve;});
    api.prepareNext=async(...args)=>{const next=await prepare(...args);await delay;return next;};
    const hold=pauseReview(api);
    const clear=store.clear;
    store.clear=async()=>{throw Error("confirmation interrupted");};
    await c.start();c.reveal();
    const save=c.grade(3);
    await hold.started;
    assert.equal(c.snapshot().queue?.card?.id,firstCard);
    unblock();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(c.snapshot().queue?.card?.note_id,second.id);
    hold.resume();await save;
    assert.equal(c.snapshot().status,"uncertain");
    assert.equal(c.snapshot().queue?.card?.id,firstCard);
    c.stop();
    store.clear=clear;
    const restart=new StudyController(localOwner,scope,api,store,randomUUID);
    await restart.start();
    assert.equal(restart.snapshot().queue?.card?.note_id,second.id);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
    assert.equal(await store.read(localOwner),null);
    restart.stop();await api.collection.open();
  }finally{f.close();}
});

test("a prepared question never replaces the conflict screen after a stale note edit", async () => {
  const f=fixture(),api=f.open();
  try{
    const {controller:c,firstCard}=await studyPair(api,f.sql());
    await c.start();await api.collection.open();
    f.sql().prepare("UPDATE notes SET version=version+1 WHERE id=(SELECT note_id FROM cards WHERE id=?)").run(firstCard);
    c.reveal();await c.grade(4);
    assert.equal(c.snapshot().status,"conflict");
    assert.equal(c.snapshot().queue,null);
    assert.equal(c.snapshot().prepared,null);
    assert.equal(c.snapshot().pending,null);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    c.stop();
  }finally{f.close();}
});

// These checks run on temporary SQLite collections, never on a learner's data.
test("in-study editor preserves the exact side, sibling schedule, media and next question", async () => {
  for (const back of [false, true]) {
    const f = fixture(), api = f.open();
    try {
      const {controller:c, firstCard} = await studyPair(api, f.sql());
      const id = String(f.sql().prepare("SELECT note_id FROM cards WHERE id=?").get(firstCard)!.note_id);
      const original = await api.request(localOwner, "/notes/" + id, isNote);
      const n = await api.collection.attachIllustration(id, original.version, randomUUID(), approvedImage());
      await c.start(); await api.collection.open();
      if (back) c.reveal();
      const before = c.snapshot(), card = before.queue!.card!;
      const snapshot = () => ["cards","events","media","decks"].map(table =>
        f.sql().prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
      const saved = snapshot();
      c.beginEdit(); assert.equal(c.snapshot().editing, true);
      c.reveal(); await c.grade(4); await c.load();
      assert.equal(c.snapshot().status, before.status);
      c.finishEdit(); assert.equal(c.snapshot().queue, before.queue);
      c.beginEdit();
      const draft = editorDraft(n);
      const { changes, issue } = studyChanges(n,draft,{...draft,meaning_en:"Light <soft> & steady"});
      assert.equal(issue,null);
      assert.deepEqual(changes,{meaning_en:"Light &lt;soft&gt; &amp; steady"});
      const body = { study_card_id: card.id, expected_card_version:card.version, expected_version:n.version, fields:changes };
      const key = randomUUID(), path = "/notes/" + id;
      const result = await write(api,"PATCH",path,isPresentation,body,key);
      c.finishEdit(result);
      assert.deepEqual(await write(api,"PATCH",path,isPresentation,body,key),result);
      const after = c.snapshot();
      assert.equal(after.status, before.status);
      assert.equal(after.queue?.card?.id, firstCard);
      assert.equal(after.queue?.card?.note_version, n.version+1);
      assert.equal(after.prepared, before.prepared);
      assert.deepEqual(after.queue?.counters,before.queue?.counters);
      assert.match(JSON.stringify(after.queue?.card?.presentation.back), /Light <soft> & steady/);
      const changed = await api.request(localOwner,path,isNote);
      assert.deepEqual(changed.fields,{...n.fields,...changes});
      assert.deepEqual(changed.media,n.media);
      assert.deepEqual(snapshot(),saved);
      c.reveal(); await c.grade(3);
      assert.equal(c.snapshot().answered,1);
      assert.equal(f.sql().prepare("SELECT card_id FROM events").get()!.card_id,Number(firstCard));
      c.stop(); await api.collection.open();
      assert.deepEqual((await f.reopen().request(localOwner,path,isNote)).fields,changed.fields);
    } finally { f.close(); }
  }
});

test("in-study editor refuses stale, unrelated and hidden field edits and rolls back failed writes",async()=>{
  const f=fixture(), api=f.open();
  try {
    const {controller:c,second}=await studyPair(api,f.sql());
    await c.start();await api.collection.open();
    const card=c.snapshot().queue!.card!, path="/notes/"+card.note_id;
    const body={study_card_id:card.id,expected_card_version:card.version,expected_version:card.note_version,fields:{meaning_en:"New text"}};
    const before=await api.request(localOwner,path,isNote);
    for(const change of [{expected_version:0},{expected_card_version:0},{fields:{image:"bad"}},{fields:{}},{deck_id:"99"},{fields:{word:""}}]){
      await assert.rejects(write(api,"PATCH",path,isPresentation,{...body,...change}));
    }
    await assert.rejects(write(api,"PATCH","/notes/"+second.id,isPresentation,body));
    f.sql().exec("CREATE TRIGGER fail_edit BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    await assert.rejects(write(api,"PATCH",path,isPresentation,body));
    assert.deepEqual(await api.request(localOwner,path,isNote),before);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    c.stop();
  }finally{f.close();}
});

test("in-study editor retains irregular answer gaps and handles editing a shown typing solution",async()=>{
  const f=fixture(),api=f.open();
  try {
    const {controller:c}=await studyPair(api,f.sql(),3);
    await c.start();await api.collection.open();
    const card=c.snapshot().queue!.card!, path="/notes/"+card.note_id;
    const n=await api.request(localOwner,path,isNote);
    const irregular={...n,fields:{...n.fields,word:"take off",sentence:"She <b>took</b> it <b>off</b>."}};
    const initial={...editorDraft(n),word:"take off",sentence:"She took it off."};
    const result=studyChanges(irregular,initial,{...initial,sentence:"She took it off at home."});
    assert.equal(result.changes.sentence,"She <b>took</b> it <b>off</b> at home.");
    assert.equal(studyChanges(n,editorDraft(n),{...editorDraft(n),word:" "}).issue,"study_edit_word_error");
    assert.equal(studyChanges(n,editorDraft(n),{...editorDraft(n),HintEN:"To glow."}).issue,"study_edit_hint_error");
    await c.gradeTyping("",true);
    c.beginEdit();assert.equal(c.snapshot().editing,true);
    const updated=await write(api,"PATCH",path,isPresentation,{study_card_id:card.id,expected_card_version:card.version+1,
      expected_version:card.note_version,fields:{extra:"A useful reminder"}});
    c.finishEdit(updated);
    assert.equal(c.snapshot().status,"answered");
    assert.equal(c.snapshot().revealedAnswer?.note_version,card.note_version+1);
    assert.ok(isQueue(c.snapshot().queue));
    c.beginEdit();
    const displayed = c.snapshot().queue!.card!;
    const editedAgain = await write(api,"PATCH",path,isPresentation,{ study_card_id:displayed.id,
      expected_card_version:displayed.version,expected_version:displayed.note_version,fields:{extra:"Second correction"} });
    c.finishEdit(editedAgain);
    assert.equal(c.snapshot().revealedAnswer?.note_version,card.note_version+2);
    assert.ok(isQueue(c.snapshot().queue));
    await c.load();assert.notEqual(c.snapshot().queue?.card?.id,card.id);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
    c.stop();await api.collection.open();
  }finally{f.close();}
});

test("in-study editor keeps unrelated Japanese readings and refreshes changed source fields",()=>{
  const raw=JSON.stringify({StudyWord:"本[ほん]",StudySentence:"本[ほん]です。",_source_fields_json:JSON.stringify({Expression:"本",Picture:"book.png"})});
  const fields={word:"本",Expression:"本",MainDefinition:"Book"};
  const result=JSON.parse(studyRendering(raw,{MainDefinition:"Book"},fields,"japanese_kiku"));
  assert.equal(result.StudySentence,"本[ほん]です。");
  assert.equal(result.StudyWord,"本[ほん]");
  assert.deepEqual(JSON.parse(result._source_fields_json),{Expression:"本",Picture:"book.png",MainDefinition:"Book"});
  const changed={...fields,Expression:"木"};
  assert.equal(JSON.parse(studyRendering(raw,{Expression:"木"},changed,"japanese_kiku")).StudyWord,"木");
  assert.equal(changed.word,"木");
});

// Stage order and day counts share the same real Personal database. Only
// the test fixture schedules synthetic cards or records synthetic grades.
test("daily progress prioritises review, then both learning states, then new in live and prepared queues", async () => {
  const f = fixture(), api = f.open();
  try {
    const d = await deck(api), scope = { deck_id: d.id, include_children: true };
    const intro = await note(api,d,"start"), learning = await note(api,d,"grow");
    const again = await note(api,d,"shine"), review = await note(api,d,"glow");
    const sql = f.sql();
    sql.prepare("UPDATE cards SET due='2027-01-01T00:00:00.000Z' WHERE ord<>1").run();
    const set = sql.prepare("UPDATE cards SET state=?, due=? WHERE note_id=? AND ord=1");
    set.run(1,"2026-11-27T10:00:00.000Z",learning.id);
    set.run(3,"2026-11-27T09:00:00.000Z",again.id);
    set.run(2,"2026-11-27T11:59:00.000Z",review.id);
    const progress = await api.collection.studyProgress(scope);
    assert.deepEqual(progress.due,{done:0,total:1});
    assert.deepEqual(progress.learn,{done:0,total:2});
    assert.deepEqual(progress.new,{done:0,total:1});
    const expected = [review,again,learning,intro];
    for (let i=0; i<expected.length; i++) {
      const current = await queue(api,d);
      assert.equal(current.card?.note_id,expected[i].id);
      const preview = await api.prepareNext(localOwner,scope,current.card!);
      assert.equal(preview?.card?.note_id,expected[i+1]?.id);
      // Hiding each synthetic card isolates the selection rule from the scheduler.
      sql.prepare("UPDATE cards SET due='2027-01-01T00:00:00.000Z' WHERE note_id=?").run(expected[i].id);
    }
    assert.equal(sql.prepare("SELECT count(*) n FROM events").get()!.n,0);
  } finally { f.close(); }
});

test("daily progress keeps the current card and expires a preview when a review becomes due",async()=>{
  const f=fixture(), api=f.open();
  try {
    const pair=await studyPair(api,f.sql());
    const d=await api.request(localOwner,"/decks/"+pair.scope.deck_id,isDeck);
    const later=await note(api,d,"late");
    f.sql().prepare("UPDATE cards SET state=2,due='2026-11-27T12:01:00.000Z' WHERE note_id=?").run(later.id);
    const c=pair.controller;
    await c.start(); await api.collection.open();
    assert.equal(c.snapshot().prepared?.card?.state,"new");
    f.setNow("2026-11-27T12:01:01Z");
    assert.equal(c.snapshot().queue?.card?.id,pair.firstCard);
    c.reveal(); await c.grade(4);
    assert.equal(c.snapshot().queue?.card?.note_id,later.id);
    assert.equal(c.snapshot().queue?.card?.state,"review");
    c.stop(); await api.collection.open();
  } finally { f.close(); }
});

test("daily progress records committed answers in the original group, survives restart and ignores a replay",async()=>{
  const f=fixture();let api=f.open();
  try {
    const d=await deck(api), scope={deck_id:d.id,include_children:true};
    await note(api,d);await note(api,d,"shine");
    // Eight templates offer only two different notes today.
    assert.deepEqual((await api.collection.studyProgress(scope)).new,{done:0,total:2});
    const first=await queue(api,d), action=body(first,1);
    if (action.typing) action.typing={answer:"",give_up:true};
    await write(api,"POST","/reviews",isReceipt,action,action.review_id);
    api=f.reopen();
    await write(api,"POST","/reviews",isReceipt,action,action.review_id);
    const after=await api.collection.studyProgress(scope);
    assert.deepEqual(after.new,{done:1,total:2});
    // The next step belongs to today even while the ten-minute wait runs.
    assert.deepEqual(after.learn,{done:0,total:1});
    assert.equal((await queue(api,d)).card?.state,"new");
    f.setNow("2026-11-27T12:11:00Z");
    const second=await queue(api,d);
    assert.equal(second.card?.state,"learning");
    const again=body(second,1);
    if (again.typing) again.typing={answer:"",give_up:true};
    await write(api,"POST","/reviews",isReceipt,again,again.review_id);
    const repeat=await api.collection.studyProgress(scope);
    assert.deepEqual(repeat.learn,{done:1,total:2});
    assert.deepEqual(repeat.new,after.new);
    f.setNow("2026-11-28T00:01:00Z");
    const tomorrow=await api.collection.studyProgress(scope);
    assert.equal(tomorrow.day,"2026-11-28");
    assert.equal(tomorrow.learn.done+tomorrow.new.done+tomorrow.due.done,0);
  }finally{f.close();}
});

test("daily progress applies child limits separately and excludes siblings, outside decks and tomorrow",async()=>{
  const f=fixture(),api=f.open();
  try{
    const d=await deck(api), a=await deck(api,"English::A",1), b=await deck(api,"English::B",5);
    await note(api,a);await note(api,a,"start");await note(api,b,"shine");
    const later=await note(api,d,"rain");await note(api,await deck(api,"EnglishTwo"),"snow");
    f.sql().prepare("UPDATE cards SET state=2, due='2026-11-27T23:59:59.999Z' WHERE note_id=?").run(later.id);
    const scope={deck_id:d.id,include_children:true};
    const whole=await api.collection.studyProgress(scope);
    assert.deepEqual(whole.new,{done:0,total:2});assert.deepEqual(whole.due,{done:0,total:1});
    assert.equal((await api.collection.studyProgress({...scope,include_children:false})).new.total,0);
    f.sql().prepare("UPDATE cards SET due='2026-11-28T00:00:00.000Z' WHERE note_id=?").run(later.id);
    assert.equal((await api.collection.studyProgress(scope)).due.total,0);
    const q=await queue(api,a), action=body(q);
    await write(api,"POST","/reviews",isReceipt,action,action.review_id);
    assert.deepEqual((await api.collection.studyProgress(scope)).new,{done:1,total:2});
    assert.deepEqual((await api.collection.studyProgress({...scope,deck_id:a.id})).new,{done:1,total:1});
    assert.deepEqual((await api.collection.studyProgress({...scope,deck_id:b.id})).new,{done:0,total:1});
  }finally{f.close();}
});

test("daily progress follows local midnight and a failed write cannot move the bar",async()=>{
  const f=fixture(),api=f.open();
  try{
    const {controller:c,scope}=await studyPair(api,f.sql());
    await c.start();await api.collection.open();
    const before=await api.collection.studyProgress(scope);
    f.sql().exec("CREATE TRIGGER block_progress BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'write error'); END;");
    c.reveal();await c.grade(4);
    assert.equal(c.snapshot().status,"uncertain");
    assert.deepEqual(await api.collection.studyProgress(scope),before);
    f.sql().exec("DROP TRIGGER block_progress");
    await c.send();
    assert.deepEqual((await api.collection.studyProgress(scope)).due,{done:1,total:1});
    c.stop();await api.collection.open();
    f.setNow("2027-03-28T00:05:00Z");
    const dst=await api.collection.studyProgress(scope);
    assert.equal(new Date(dst.until).toISOString(),"2027-03-28T23:00:00.000Z");
  }finally{f.close();}
});

// Exercise the public controller and the actual SQLite transaction together.
// No production collection or real study answers are used in these tests.
test("undo restores the exact schedule, counters and statistics before grading again", async () => {
  for (const rating of [1,3,4] as const) {
    const f=fixture(), api=f.open();
    try {
      const {controller:c,firstCard,scope,second}=await studyPair(api,f.sql());
      const original=() => f.sql().prepare("SELECT state,due,memory FROM cards WHERE id=?").get(firstCard);
      const before=original(), progress=await api.collection.studyProgress(scope);
      await c.start();await api.collection.open();
      const first=c.snapshot().queue!.card!;
      c.reveal();await c.grade(rating);
      const id=c.snapshot().undoReviewId!;
      assert.ok(id);assert.equal(c.snapshot().queue?.card?.note_id,second.id);
      assert.equal((await api.request(localOwner,"/statistics?period=7",isStatistics)).today.answers,1);
      await Promise.all([c.undoLast(id),c.undoLast(id)]);
      const restored=c.snapshot();
      assert.equal(restored.queue?.card?.id,firstCard);
      assert.equal(restored.queue?.card?.template_key,first.template_key);
      assert.equal(restored.queue?.card?.version,first.version+2);
      assert.equal(restored.status,"back");assert.equal(restored.answered,0);
      assert.equal(restored.undoReviewId,undefined);
      assert.deepEqual(original(),before);
      assert.deepEqual(await api.collection.studyProgress(scope),progress);
      assert.equal((await api.request(localOwner,"/statistics?period=7",isStatistics)).today.answers,0);
      await assert.rejects(api.request(localOwner,"/reviews/"+id,isReceipt), /NOT_FOUND/);
      await c.grade(3);
      assert.equal(c.snapshot().answered,1);
      await c.undoLast(id); // A delayed tap may not target the correction.
      assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
      assert.equal(f.sql().prepare("SELECT rating FROM events").get()!.rating,3);
      assert.notEqual(c.snapshot().undoReviewId,id);
      c.stop(); await api.collection.open();
    } finally { f.close(); }
  }
});

test("undo during a delayed write targets the pending answer and survives a double tap",async()=>{
  const f=fixture(),api=f.open();
  try {
    const {controller:c,firstCard,store}=await studyPair(api,f.sql());
    await c.start();await api.collection.open();
    const hold=pauseReview(api);
    c.reveal();const saving=c.grade(4);
    await hold.started;
    const id=c.snapshot().pending!.body.review_id;
    await c.undoLast(id);await c.undoLast(id);
    assert.ok(c.snapshot().undoing);
    assert.equal(c.snapshot().queue?.card?.id,firstCard);
    assert.equal(c.snapshot().status,"back");
    c.reveal();await c.grade(1);c.beginEdit();
    assert.ok(!c.snapshot().editing);
    assert.equal((await store.read(localOwner))?.body.review_id,id);
    hold.resume();await saving;
    assert.equal(c.snapshot().status,"back");
    assert.equal(c.snapshot().queue?.card?.id,firstCard);
    assert.equal(c.snapshot().pending,null);assert.equal(await store.read(localOwner),null);
    assert.equal(c.snapshot().answered,0);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    c.stop();await api.collection.open();
  } finally { f.close(); }
});

test("undo reopens typing for correct answers and give-up, preserving subsequent text edits",async()=>{
  for (const giveUp of [false,true]) {
    const f=fixture(),api=f.open();
    try {
      const {controller:c,firstCard}=await studyPair(api,f.sql(),3);
      await c.start();await api.collection.open();
      const card=c.snapshot().queue!.card!;
      await c.gradeTyping(giveUp?"":card.presentation.typing!.answer,giveUp);
      {
        assert.equal(c.snapshot().status,"answered");
        c.beginEdit();
        const edited=await write(api,"PATCH","/notes/"+card.note_id,isPresentation,{
          study_card_id:firstCard, expected_card_version:card.version+1,
          expected_version:card.note_version,fields:{meaning_en:"The revised definition"}});
        c.finishEdit(edited);
      }
      await c.undoLast(c.snapshot().undoReviewId!);
      assert.equal(c.snapshot().status,"front");
      assert.equal(c.snapshot().queue?.card?.id,firstCard);
      assert.equal(c.snapshot().revealedAnswer,null);
      assert.equal(c.snapshot().queue?.card?.note_version,card.note_version+1);
      assert.match(JSON.stringify(c.snapshot().queue?.card?.presentation.back),/revised definition/);
      await c.gradeTyping(card.presentation.typing!.answer,false);
      assert.equal(c.snapshot().answered,1);
      assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
      c.stop(); await api.collection.open();
    }finally{ f.close(); }
  }
});

// The new queue randomises sibling templates. Cover each side explicitly
// so neither template can make a correct restore look like a regression.
for (const ord of [1,3] as const) {
  const template = ord === 3 ? "english_typing" : "english_recognition";
  const restoredSide = ord === 3 ? "front" : "back";
  test("undo on completion survives reopen, frees the new slot and rejects an old review replay: " + template, async () => {
    const f=fixture();let api=f.open();
    try {
      const parent=await deck(api), child=await deck(api,"English::A",1);
      await note(api,child); await note(api,child,"shine");
      f.sql().prepare("UPDATE cards SET due='2027-01-01T00:00:00.000Z' WHERE ord<>?").run(ord);
      const scope={deck_id:parent.id,include_children:true};
      const q=await queue(api,parent), action=body(q,4);
      assert.equal(q.card?.template_key,template);
      await write(api,"POST","/reviews",isReceipt,action,action.review_id);
      api=f.reopen();
      const c=new StudyController(localOwner,scope,api,memoryPendingStore(),randomUUID);
      await c.start();
      assert.equal(c.snapshot().status,"complete");
      assert.equal(c.snapshot().undoReviewId,action.review_id);
      assert.equal((await api.collection.studyProgress(scope)).new.done,1);
      await assert.rejects(api.collection.undoReview({...scope,include_children:false},action.review_id),/CONFLICT/);
      const undo = c.undoLast(action.review_id);
      assert.equal(c.snapshot().queue?.card?.id,q.card!.id);
      assert.equal(c.snapshot().status,restoredSide);
      assert.equal(c.snapshot().undoPreview,true);
      await undo;
      assert.equal(c.snapshot().status,restoredSide);
      assert.equal(c.snapshot().queue?.card?.id,q.card!.id);
      assert.equal(c.snapshot().queue?.counters.new,1);
      assert.equal(c.snapshot().answered,0);
      assert.deepEqual((await api.collection.studyProgress(scope)).new,{done:0,total:1});
      await assert.rejects(write(api,"POST","/reviews",isReceipt,action,action.review_id),/STALE_VERSION/);
      assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
      c.stop();await api.collection.open();
      assert.equal((await queue(f.reopen(),parent)).undo_review_id,undefined);
    }finally{ f.close(); }
  });
}

test("undo rejects earlier grades, stale versions and other days without deleting history",async()=>{
  const f=fixture(),api=f.open();
  try {
    const {controller:c,scope}=await studyPair(api,f.sql());
    await c.start();await api.collection.open();
    c.reveal();await c.grade(4);const first=c.snapshot().undoReviewId!;
    c.reveal();await c.grade(3);const last=c.snapshot().undoReviewId!;
    await assert.rejects(api.collection.undoReview(scope,first),/CONFLICT/);
    await assert.rejects(api.undoReview("other",scope,last),/FORBIDDEN/);
    f.setNow("2026-11-28T00:00:01Z");
    await assert.rejects(api.collection.undoReview(scope,last),/CONFLICT/);
    f.setNow("2026-11-27T12:01:00Z");
    f.sql().prepare("UPDATE cards SET version=version+1 WHERE id=(SELECT card_id FROM events WHERE id=?)").run(last);
    await c.undoLast(last);
    assert.equal(c.snapshot().status,"conflict");
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,2);
    c.stop();
  }finally{f.close();}
});

test("undo shows the previous card before storage responds and serializes one correction",async()=>{
  for(const ord of [1,3]) {
    const f=fixture(),api=f.open();
    try {
      const {controller:c,firstCard}=await studyPair(api,f.sql(),ord);
      await c.start();await api.collection.open();
      const answer=c.snapshot().queue!.card!.presentation.typing?.answer;
      if(ord===3) await c.gradeTyping("",true);
      else { c.reveal();await c.grade(4); }
      const original=api.undoReview.bind(api);
      let resume!:()=>void;
      const gate=new Promise<void>(done=>{resume=done;});
      api.undoReview=async(...params)=>{await gate;return original(...params);};
      const undo=c.undoLast(c.snapshot().undoReviewId!);
      assert.ok(c.snapshot().undoPreview);
      assert.equal(c.snapshot().queue?.card?.id,firstCard);
      assert.equal(c.snapshot().status,ord===3?"front":"back");
      assert.equal(c.snapshot().revealedAnswer,null);
      if(ord===3) await c.gradeTyping(answer!,false);
      else await c.grade(3);
      await c.grade(1);
      assert.equal(c.snapshot().correctionQueued,true);
      assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
      resume();await undo;
      assert.equal(c.snapshot().answered,1);
      assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
      assert.equal(f.sql().prepare("SELECT rating FROM events").get()!.rating,ord===3?4:3);
      c.stop();await api.collection.open();
    }finally{f.close();}
  }
});

test("undo failure rolls back the card and event together and a retry retains the same target",async()=>{
  const f=fixture(),api=f.open();
  try {
    const {controller:c,firstCard}=await studyPair(api,f.sql());
    await c.start();await api.collection.open();c.reveal();await c.grade(4);
    const id=c.snapshot().undoReviewId!;
    const snapshot=()=>f.sql().prepare("SELECT * FROM cards WHERE id=?").get(firstCard);
    const graded=snapshot();
    f.sql().exec("CREATE TRIGGER reject_undo BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END;");
    const failing=c.undoLast(id);
    await c.grade(3);
    await failing;
    assert.equal(c.snapshot().status,"undo-error");
    assert.equal(c.snapshot().correctionQueued,false);
    assert.deepEqual(snapshot(),graded);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,1);
    f.sql().exec("DROP TRIGGER reject_undo");
    await c.undoLast(id); assert.equal(c.snapshot().status,"back");
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n,0);
    c.stop(); await api.collection.open();
  }finally{f.close();}
});

test("per-deck new-card quotas, siblings and parent paths respect the local study day", async () => {
  const f = fixture(), api = f.open();
  try {
    const parent = await deck(api), child = await deck(api, "English::IELTS", 1);
    await note(api, child, "glow"); await note(api, child, "shine");
    const q = await queue(api, parent); assert.equal(q.counters.new, 1);
    const action = body(q); await write(api, "POST", "/reviews", isReceipt, action, action.review_id);
    assert.equal((await queue(api, parent)).counters.new, 0);
    f.setNow("2026-11-28T00:01:00Z");
    assert.equal((await queue(api, parent)).counters.new, 1);
    const renamed = await write(api, "PATCH", "/decks/" + parent.id, isDeck, { expected_version: parent.version, path: "Languages" });
    assert.equal((await api.request(localOwner, "/decks/" + child.id, isDeck)).path, "Languages::IELTS");
    assert.equal(renamed.counters.new, 1);
  } finally { f.close(); }
});

test("move, delete and stale note versions do not reset another note's memory", async () => {
  const f = fixture(), api = f.open();
  try {
    const a = await deck(api), b = await deck(api, "Other");
    const n = await note(api, a), other = await note(api, a, "shine");
    const before = f.sql().prepare("SELECT memory FROM cards WHERE note_id=? ORDER BY id").all(n.id);
    const moved = await write(api, "PATCH", "/notes/" + n.id, isNote, { expected_version: n.version, deck_id: b.id });
    assert.equal(moved.deck_id, b.id);
    assert.deepEqual(f.sql().prepare("SELECT memory FROM cards WHERE note_id=? ORDER BY id").all(n.id), before);
    await assert.rejects(write(api, "PATCH", "/notes/" + n.id, isNote, { expected_version: n.version, fields: { word: "wrong" } }), /STALE_VERSION/);
    await write(api, "DELETE", `/notes/${other.id}?expected_version=${other.version}`, (v): v is undefined => v === undefined);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM cards").get()!.n, 2);
    assert.deepEqual(f.sql().prepare("SELECT memory FROM cards WHERE note_id=? ORDER BY id").all(n.id), before);
  } finally { f.close(); }
});

test("typing rejects a wrong answer without saving a review; successful retries persist", async () => {
  const f = fixture(), api = f.open();
  try {
    const d = await deck(api), n = await note(api, d);
    const c = f.sql().prepare("SELECT id,version FROM cards WHERE note_id=? AND ord=3").get(n.id)!;
    const action: ReviewBody = { review_id: randomUUID(), card_id: String(c.id), expected_version: Number(c.version), expected_note_version: n.version, rating: 4, typing: { answer: "wrong", give_up: false } };
    await assert.rejects(write(api, "POST", "/reviews", isReceipt, action, action.review_id), /WRONG_ANSWER/);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n, 0);
    await write(api, "POST", "/reviews", isReceipt, { ...action, typing: { answer: "GLOW", give_up: false } }, action.review_id);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n, 1);
  } finally { f.close(); }
});

test("Personal rejects foreign owners and keeps display-only previews from changing scheduling", async () => {
  const f = fixture(), api = f.open();
  try {
    const d = await deck(api), n = await note(api, d);
    const before = f.sql().prepare("SELECT * FROM cards ORDER BY id").all();
    const cards = await api.request(localOwner, `/notes/${n.id}/cards`, isCardPage);
    for (const c of cards.items) await api.request(localOwner, `/cards/${c.id}/presentation`, isPresentation);
    assert.deepEqual(f.sql().prepare("SELECT * FROM cards ORDER BY id").all(), before);
    await assert.rejects(api.request("server-owner", "/me", isProfile), /FORBIDDEN/);
    await assert.rejects(api.request(localOwner, "https://evil.invalid/me", isProfile), /INVALID_REQUEST/);
  } finally { f.close(); }
});

test("calendar scheduling preserves the recorded DST and retention behavior", async () => {
  const expected = JSON.parse(readFileSync(new URL("./fixtures/scheduling-parity.json", import.meta.url), "utf8"));
  for (const zone of ["Europe/London", "Asia/Tokyo"]) for (const retention of [0.85, 0.875, 0.9, 0.925, 0.95]) for (const state of [0, 1, 2, 3]) {
    const at = new Date("2026-10-25T00:30:00Z"), memory = { ...freshMemory(at), state, stability: state ? 8 : 0, difficulty: state ? 5 : 0, reps: state ? 4 : 0, last_review: state ? "2026-10-22T23:30:00Z" : undefined };
    const p = { ...await profileForTest(), study_time_zone: zone, request_retention: retention };
    for (const rating of [1, 3, 4] as const) {
      const local = schedule(memory, rating, at, p);
      const server = expected.find((row: any) => row.zone === zone && row.retention === retention && row.state === state && row.rating === rating);
      assert.equal(local.due, server.due); assert.equal(local.stability, server.stability); assert.equal(local.difficulty, server.difficulty);
    }
  }
  assert.equal(dateKey(nextDay(new Date("2026-03-28T23:00:00Z"), 2, "Europe/London"), "Europe/London"), "2026-03-30");
});
async function profileForTest() { const { initialProfile } = await import("../src/personal/collection"); return initialProfile; }

test("manual English templates preserve recorded block order, photo sides and source placement", async () => {
  const expected = JSON.parse(readFileSync(new URL("./fixtures/presentation-parity.json", import.meta.url), "utf8"));
  const fields = { word: "glow", sentence: "The stars glow at night.", meaning_en: "To give light", meaning_ru: "Светиться", HintEN: "To give light", transcription: "/ɡləʊ/", extra: "A steady light.", source: "The Film", synonyms: "shine" };
  const imageId = randomUUID();
  const n: Note = { id: "1", version: 1, deck_id: "1", note_type: "english_context", fields, media: [] };
  for (const path of ["English::Movies::Film", "English::IELTS"]) for (const ord of [0, 1, 2, 3]) {
    const local = localPresentation({ id: "1", version: 1, ord }, n, path, [{ type: "image", asset_id: imageId, mime_type: "image/png" }]);
    const server = expected.find((row: any) => row.path === path && row.ord === ord);
    for (const side of ["front", "back"] as const) assert.deepEqual(local[side].blocks.map(b => b.role), server[side]);
    if (ord === 3) assert.equal(local.typing!.answer, server.answer);
  }
});

test("Personal validates English and Russian clues using the existing shared quality checks", async () => {
  const f = fixture(), api = f.open();
  try {
    const d = await deck(api);
    for (const fields of [{ word: "glow", HintEN: "A glowing steady light" }, { word: "paradox", meaning_ru: "Парадокс" }]) {
      await assert.rejects(write(api, "POST", "/notes", isNote, { deck_id: d.id, note_type: "english_context", fields }), /INVALID_REQUEST/);
    }
    assert.equal(f.sql().prepare("SELECT count(*) n FROM notes").get()!.n, 0);
  } finally { f.close(); }
});


test("Personal statistics retains imported history, follows :: branches and current deck membership, and never mutates data", async () => {
  const f = fixture(), api = f.open();
  try {
    const root = await deck(api, "English"), sub = await deck(api, "English::Movies"), other = await deck(api, "Other");
    const a = await note(api, root), b = await note(api, sub), c = await note(api, other);
    const sql = f.sql(), card = (n: Note) => Number(sql.prepare("SELECT id FROM cards WHERE note_id=? ORDER BY id LIMIT 1").get(Number(n.id))!.id);
    const ca = card(a), cb = card(b), cc = card(c);
    const add = (key: string, cardId: number, n: Note, at: string, rating: number, before: number, detail: object = {}) => sql.prepare("INSERT INTO events(id,card_id,note_id,deck_id,day,state_before,rating,at,detail) VALUES(?,?,?,?,?,?,?,?,?)").run(key,cardId,Number(n.id),Number(n.deck_id),at.slice(0,10),before,rating,at,JSON.stringify(detail));
    add("old-first",ca,a,"2026-10-01T12:00:00Z",4,0);
    add("recent-pass",ca,a,"2026-11-27T11:00:00Z",3,2,{ before: { scheduled_days: 25 } });
    add("recent-again",cb,b,"2026-11-27T11:01:00Z",1,2);
    add("repeat-same-day",ca,a,"2026-11-27T11:02:00Z",1,3);
    add("other",cc,c,"2026-11-27T11:03:00Z",4,0);
    add("deleted",99999,{...a,id:"99999"},"2026-11-27T11:04:00Z",3,2);
    // Simulate an old imported note: missing creation time must not become 1970 or today.
    sql.prepare("DELETE FROM metadata WHERE key=?").run("note-created:"+a.id);
    const dump = () => JSON.stringify(["metadata","notes","cards","events","receipts"].map(t=>sql.prepare("SELECT * FROM "+t).all()));
    const before = dump(), stats = (path: string) => api.request(localOwner,path,isStatistics);
    const all = await stats("/statistics?period=7");
    assert.equal(all.summary.answers,5);assert.equal(all.today.answers,5);assert.equal(all.summary.cards,4);
    assert.equal(all.summary.introduced,3); // a's first answer is outside the selected range.
    assert.equal(all.collection.startedNotes,3);assert.equal(all.addedUnknown,1);assert.equal(all.added.reduce((s,d)=>s+d.notes,0),2);
    assert.equal(all.recall.total,3);assert.equal(all.recall.mature.total,1);assert.equal(all.recall.unknown.total,2);
    const branch = await stats(`/statistics?period=7&deck_id=${root.id}`);
    assert.equal(branch.summary.answers,3);assert.equal(branch.collection.notes,2);assert.equal(branch.summary.introduced,1);
    const only = await stats(`/statistics?period=7&deck_id=${root.id}&include_children=false`);
    assert.equal(only.summary.answers,2);assert.equal(only.summary.introduced,0);
    const lifetime = await stats("/statistics?period=all");assert.equal(lifetime.summary.answers,6);assert.equal(lifetime.range.start,"2026-10-01");
    assert.equal(dump(),before);
    await assert.rejects(stats("/statistics?period=oops"));await assert.rejects(stats("/statistics?deck_id=9999"));
    // History belongs to the current note deck, while collection-wide deleted history remains.
    await write(api,"PATCH",`/notes/${b.id}`,isNote,{expected_version:b.version,deck_id:other.id});
    assert.equal((await stats(`/statistics?period=all&deck_id=${root.id}`)).summary.answers,3);
    await write(api,"DELETE",`/notes/${a.id}?expected_version=${a.version}`, (v): v is undefined => v===undefined,undefined);
    assert.equal((await stats("/statistics?period=all")).summary.answers,6);
  } finally { f.close(); }
});

test("Personal statistics uses the study timezone across midnight and DST, with empty and restarted collections", async () => {
  const f = fixture(), api = f.open();
  try {
    f.setNow("2026-07-02T00:10:00Z");
    const empty = await api.request(localOwner,"/statistics?period=all",isStatistics);
    assert.equal(empty.summary.answers,0);assert.equal(empty.range.start,"2026-07-02");assert.equal(empty.addedUnknown,0);
    const d = await deck(api), n = await note(api,d), sql=f.sql();
    const cardId=Number(sql.prepare("SELECT id FROM cards WHERE note_id=? LIMIT 1").get(Number(n.id))!.id);
    sql.prepare("INSERT INTO events(id,card_id,note_id,deck_id,day,state_before,rating,at,detail) VALUES(?,?,?,?,?,?,?,?,?)").run("midnight",cardId,Number(n.id),Number(d.id),"2026-07-02",0,4,"2026-07-01T23:30:00Z","{}");
    const s=await api.request(localOwner,"/statistics?period=7",isStatistics);assert.equal(s.today.answers,1);assert.equal(s.daily.at(-1)!.introduced,1);assert.equal(s.added.at(-1)!.notes,1);
    const reopened=f.reopen();assert.deepEqual(await reopened.request(localOwner,"/statistics?period=7",isStatistics),s);
    f.setNow("2026-10-26T12:00:00Z");const fall=await reopened.request(localOwner,"/statistics?period=7",isStatistics);
    assert.equal(fall.range.dates.length,7);assert.equal(new Set(fall.range.dates).size,7);
  } finally { f.close(); }
});


const imageFixture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=";
const approvedImage = () => ({bytes:decodeIllustration(imageFixture),model:"gpt-image-2.6-flare",style:"Naruto anime, warm colors",review:{depicts_meaning:true as const,follows_style:true as const,no_written_answer:true as const}});

test("pictures follow individual meanings after reopen, including flags and independent replacement",async()=>{
  const f=fixture(), api=f.open();
  try {
    const d=await deck(api), entry=await write(api,"POST","/notes",isNote,{
      deck_id:d.id,note_type:"english_context",fields:{word:"explosion",meaning_ru:"взрыв",sentence:"An explosion shakes the valley."}});
    const first=randomUUID(), second=randomUUID(), third=randomUUID();
    const saved=await api.collection.attachIllustration(entry.id,entry.version,first,approvedImage());
    await write(api,"PATCH","/notes/"+entry.id,isNote,{expected_version:saved.version,
      add_meaning:{ru:"резкий рост",example:"We see an explosion in demand this winter."}});
    const list=await api.request(localOwner,"/notes/"+entry.id+"/cards",isCardPage);
    const current=await api.request(localOwner,"/notes/"+entry.id,isNote);
    const show=(client:typeof api,i:number)=>client.request(localOwner,"/cards/"+list.items[i].id+"/presentation",isPresentation);
    const contains=(side:unknown,id:string)=>JSON.stringify(side).includes(id);
    assert.equal(list.items.length,3);
    assert.ok(!contains(await show(api,2),first));
    const rows=()=>f.sql().prepare("SELECT * FROM cards ORDER BY id").all();
    const before=rows();
    await assert.rejects(api.collection.attachIllustration(entry.id,current.version,second,approvedImage(),1));
    const updated=await api.collection.attachIllustration(entry.id,current.version,second,approvedImage(),0);
    assert.equal((await api.collection.attachIllustration(entry.id,current.version,second,approvedImage(),0)).version,updated.version);
    const reopened=f.reopen();
    const recognition=await show(reopened,0), primary=await show(reopened,1), extra=await show(reopened,2);
    assert.ok(contains(recognition.front,first)&&!contains(recognition.front,second));
    assert.ok(contains(recognition.back,first)&&contains(recognition.back,second));
    assert.ok(contains(primary.front,first)&&!contains(primary,second));
    assert.ok(contains(extra.front,second)&&contains(extra.back,second)&&!contains(extra,first));
    const editor=await reopened.request(localOwner,"/notes/"+entry.id,isNote);
    assert.equal(editor.editorMedia?.meanings?.[0].id,second);
    assert.equal(await reopened.collection.imageMark(list.items[2].id,first),null);
    await reopened.collection.setImageMark(entry.id,first,true);
    await reopened.collection.setImageMark(entry.id,second,true);
    const flags=await reopened.collection.imageReplacements();
    assert.equal(flags.length,2);
    assert.match(flags.find(x=>x.senseIndex===0)!.sentence,/demand/);
    await reopened.collection.attachIllustration(entry.id,updated.version,third,approvedImage(),0);
    assert.deepEqual((await reopened.collection.imageReplacements()).map(x=>x.assetId),[first]);
    assert.ok(contains(await show(reopened,2),third)&&!contains(await show(reopened,2),second));
    assert.ok(contains(await show(reopened,1),first));
    assert.deepEqual(rows(),before);
  } finally {f.close();}
});

test("one offline mark follows both active cards without changing a pending grade, history or media", async () => {
  const f = fixture(), api = f.open(), original = globalThis.fetch;
  try {
    const d = await deck(api), n = await note(api, d), asset = randomUUID();
    const saved = await api.collection.attachIllustration(n.id, n.version, asset, approvedImage());
    const q = await queue(api, d), action = body(q), sql = f.sql();
    const snapshot = () => ["notes","cards","media","events","receipts"].map(table =>
      sql.prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
    const before = snapshot();
    globalThis.fetch = async () => { throw Error("Flags must stay offline"); };
    // A double tap sets the requested value twice and cannot invert it.
    await Promise.all([true, true].map(flag => api.collection.setImageMark(n.id, asset, flag)));
    const cards = sql.prepare("SELECT id FROM cards WHERE note_id=?").all(n.id);
    assert.equal(cards.length, 2);
    for (const c of cards) assert.deepEqual(await api.collection.imageMark(String(c.id), asset),
      {noteId: n.id, assetId: asset, marked: true});
    assert.equal(await api.collection.imageMark(q.card!.id, randomUUID()), null);
    assert.deepEqual(await api.collection.imageReplacements(), [
      {noteId: n.id, assetId: asset, word: "glow", sentence: "The stars glow at night.", path: "English"}
    ]);
    assert.deepEqual(snapshot(), before);
    const reopened = f.reopen();
    assert.equal((await reopened.collection.imageReplacements()).length, 1);
    assert.equal(action.expected_note_version, saved.version);
    await write(reopened, "POST", "/reviews", isReceipt, action, action.review_id);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM events").get()!.n, 1);
    await reopened.collection.setImageMark(n.id, asset, false);
    assert.deepEqual(await reopened.collection.imageReplacements(), []);
    assert.equal((await reopened.request(localOwner, "/notes/" + n.id, isNote)).fields.image, saved.fields.image);
  } finally { globalThis.fetch = original; f.close(); }
});

test("only a committed replacement clears the flag and stale actions cannot edit the next one", async () => {
  const f = fixture(), api = f.open();
  try {
    const n = await note(api, await deck(api)), asset = randomUUID(), next = randomUUID();
    const saved = await api.collection.attachIllustration(n.id, n.version, asset, approvedImage());
    await api.collection.setImageMark(n.id, asset, true);
    await assert.rejects(api.collection.attachIllustration(n.id, n.version, next, approvedImage()));
    // Fail after updating the image reference and deleting the flag. The
    // transaction must restore both values together, including on reopen.
    f.sql().exec("CREATE TRIGGER fail_save BEFORE INSERT ON metadata WHEN NEW.key='personal-image-style' BEGIN SELECT RAISE(ABORT,'simulated write error'); END;");
    await assert.rejects(api.collection.attachIllustration(n.id, saved.version, next, approvedImage()));
    assert.equal((await api.collection.imageReplacements())[0].assetId, asset);
    assert.equal((await api.request(localOwner, "/notes/" + n.id, isNote)).fields.image, saved.fields.image);
    f.sql().exec("DROP TRIGGER fail_save");
    const updated = await api.collection.attachIllustration(n.id, saved.version, next, approvedImage());
    assert.deepEqual(await api.collection.imageReplacements(), []);
    assert.deepEqual(await api.collection.download(asset, "image/png"), approvedImage().bytes);
    await assert.rejects(api.collection.setImageMark(n.id, asset, true));
    await api.collection.setImageMark(n.id, next, true);
    await api.collection.setImageMark(n.id, asset, false);
    await api.collection.attachIllustration(n.id, saved.version, next, approvedImage());
    assert.equal((await api.collection.imageReplacements())[0].assetId, next);
    const path = "/notes/" + n.id + "?expected_version=" + updated.version;
    await api.collection.request(path, { method: "DELETE", path, key: randomUUID() });
    assert.equal(f.sql().prepare("SELECT count(*) n FROM metadata WHERE key GLOB 'replace-image:*'").get()!.n, 0);
  } finally { f.close(); }
});

test("legacy image paths work, unrelated files and Movies descendants are excluded", async () => {
  const f = fixture(), api = f.open();
  try {
    const d = await deck(api), n = await note(api, d), other = await note(api,d,"shine");
    const asset = randomUUID(), saved = await api.collection.attachIllustration(n.id, n.version, asset, approvedImage());
    f.sql().prepare("UPDATE media SET source_path='legacy.jpg' WHERE id=?").run(asset);
    f.sql().prepare("UPDATE notes SET fields=? WHERE id=?").run(
      JSON.stringify({ ...saved.fields, image: '<img src="legacy.jpg">' }), n.id);
    const card = String(f.sql().prepare("SELECT id FROM cards WHERE note_id=?").get(n.id)!.id);
    assert.equal((await api.collection.imageMark(card,asset))?.marked, false);
    await assert.rejects(api.collection.setImageMark(other.id, asset, true));
    await api.collection.setImageMark(n.id, asset, true);
    assert.equal((await api.collection.imageReplacements()).length, 1);
    f.sql().prepare("UPDATE decks SET path='English::MoViEs::Drama' WHERE id=?").run(d.id);
    assert.equal(await api.collection.imageMark(card,asset), null);
    await assert.rejects(api.collection.setImageMark(n.id, asset, true));
    assert.deepEqual(await api.collection.imageReplacements(), []);
  } finally { f.close(); }
});

test("Personal image generation plans and reviews the scene before rendering, without retrying provider failures", async () => {
  const fields={word:"palisade",meaning_en:"A strong fence made from wooden stakes",sentence:"A palisade surrounds the village."};
  let calls=0, renders=0, rejectVision=false;
  const provider=async (url: RequestInfo | URL, options?: RequestInit) => {
    calls++;assert.match(String(url),/^https:\/\/api\.openai\.com\/v1\/(images\/generations|responses)$/);assert.equal(options?.redirect,"error");
    const body=JSON.parse(String(options?.body));assert.doesNotMatch(JSON.stringify(body),/sk-test-only/);
    if(String(url).endsWith("generations")){renders++;assert.equal(body.n,1);
      assert.deepEqual([body.model,body.size,body.quality,body.output_format],["gpt-image-2.6-flare","816x816","low","webp"]);
      assert.equal(body.output_compression,35);assert.match(body.prompt,/Naruto/);return Response.json({data:[{b64_json:"UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAoBCJaQAA3AA/vnQQAA="}]});}
    const value=body.text.format.name==='vocabulary_image_plan'
      ? {exact_sense:'A fence of wooden stakes',reference_kind:'public_world',alternatives:['A close view of a timber palisade','Workers placing wooden stakes'],selection_reason:'Wooden stakes directly show the meaning.',scene:'A palisade of tall wooden stakes surrounding the village',setting:'Naruto village, a plausible fence',avoid:['Answer labels'],source_urls:['https://example.org/palisade']}
      : body.text.format.name==='vocabulary_image_plan_review'
        ? {exact_meaning:true,best_fit:true,consistent_setting:true,supported_reference:true,matches_participants:true,matches_event:true,fits_roles:true,issues:[]}
        : {depicts_meaning:true,follows_style:true,no_written_answer:true,matches_plan:true,matches_participants:true,matches_event:!rejectVision,fits_roles:true,consistent_setting:true};
    return Response.json({status:'completed',output:[{type:'web_search_call',action:{sources:[{url:'https://example.org/palisade'}]}},{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
  };
  const result=await generatePersonalIllustration(fields,"Naruto anime",{apiKey:"sk-test-only-not-a-real-credential",fetch:provider});assert.equal(calls,4);assert.equal(renders,1);assert.equal(result.bytes.length,44);assert.equal(result.mime,"image/webp");
  calls=0;
  await assert.rejects(generatePersonalIllustration(fields,"Naruto",{apiKey:"synthetic",fetch:async()=>{calls++;return Response.json({error:{code:"insufficient_quota",message:"never surface this raw text"}},{status:429});}}),/insufficient_quota/);assert.equal(calls,1);
  rejectVision=true;
  await assert.rejects(generatePersonalIllustration(fields,"Naruto",{apiKey:"synthetic",fetch:provider}),/PERSONAL_IMAGE_REVIEW_FAILED/);
  assert.equal(renders,2);
  assert.throws(()=>decodeIllustration("aHRtbA=="),/PERSONAL_IMAGE_INVALID/);
  const abort=new AbortController();calls=0;await assert.rejects(generatePersonalIllustration(fields,"Naruto",{apiKey:"synthetic",signal:abort.signal,fetch:async()=>{calls++;abort.abort();return Response.json({status:'completed'});}}),/CANCELLED/);assert.equal(calls,1);
});


test("one word creates exactly the requested directions with verified audio, image and independent schedules", async () => {
  const f=fixture(), originalFetch=globalThis.fetch;
  let api=f.open();
  globalThis.fetch=async()=>Response.json({query:{pages:[{missing:true}]}});
  try {
    const d=await deck(api), movie=await deck(api,"English::Movies");
    const mock=syntheticPersonalProvider();
    const original=await preparePersonalSuggestion({id:randomUUID(),deck_id:d.id,draft:{...emptyDraft(),word:"glow"},studyExample:true,illustrationStyle:"Woodcut"},
      {apiKey:"sk-synthetic-personal-test-only",fetch:async (url,args)=>{
        const r=await mock.provider(url,args);
        return new Response((await r.text()).replaceAll("provided","generated_example"));
      }});
    const context=mock.calls.find(c=>c.text.format.name==="memory_loop_target_context")!;
    assert.match(context.instructions,/Received Pronunciation/);
    assert.match(context.instructions,/5 to 13 words/);
    assert.match(context.input[0].content[0].text,/Woodcut/);
    assert.doesNotMatch(context.instructions,/Woodcut/);
    const audio=pronunciationWave(new Uint8Array(new Int16Array(7000).fill(4000).buffer));
    const image=approvedImage();
    for (const mode of ["recognition","typing","both"] as const) {
      const draft=startCreation({deckId:d.id,mode,word:"glow",style:image.style},randomUUID);
      const ready={...draft,audio,image,suggestion:{...original,id:draft.id}};
      const stages:string[]=[];
      await prepareCreation(ready,{apiKey:"",fetch:async()=>{throw Error("No purchases on retry");}},stage=>stages.push(stage));
      assert.deepEqual(stages,[]);
      const other=startCreation({...ready.input,style:"Ink"},randomUUID,ready);
      assert.equal(other.image,undefined);assert.equal(other.audio,audio);
      assert.equal(startCreation({...ready.input,word:"sun"},randomUUID,ready).audio,undefined);
      await assert.rejects(api.collection.saveCreatedCard({...ready,audio:new Uint8Array()}));
      await assert.rejects(api.collection.saveCreatedCard({...ready,suggestion:{...original,canonical:{...original.canonical,meaning_ru:"изменено"}}}));
      await assert.rejects(api.collection.saveCreatedCard({...ready,input:{...ready.input,deckId:movie.id},suggestion:{...original,deck_id:movie.id}}));
      const size=()=>f.sql().prepare("SELECT COUNT(*) AS n FROM media").get()!.n;
      const before=size();
      f.sql().exec("CREATE TRIGGER fail_audio BEFORE INSERT ON media WHEN NEW.mime='audio/wav' BEGIN SELECT RAISE(ABORT,'device full'); END");
      await assert.rejects(api.collection.saveCreatedCard(ready),/device full/);
      f.sql().exec("DROP TRIGGER fail_audio");
      assert.equal(size(),before);
      // A draft and its previews never insert an extra row before Save.
      await assert.rejects(api.collection.saveCreatedCard(ready,{audio:"forged"}));
      await assert.rejects(api.collection.saveCreatedCard(ready,{sentence:"A sentence without the target."}));
      const edits: Record<string,string> = mode==="both" ? {meaning_ru:"сиять"} : {};
      const saved=await api.collection.saveCreatedCard(ready,edits);
      assert.equal(saved.fields.meaning_ru,edits.meaning_ru ?? original.fields.meaning_ru);
      const meta=f.sql().prepare("SELECT rendering FROM notes WHERE id=?").get(saved.id)!;
      assert.equal(String(meta.rendering).includes("QualityReview"),mode!=="both");
      await assert.rejects(api.collection.saveCreatedCard(ready,{meaning_ru:"другой перевод"}));
      api=f.reopen();
      assert.equal((await api.collection.saveCreatedCard(ready,edits)).id,saved.id);
      assert.equal(size(),Number(before)+2);
      assert.deepEqual(await api.collection.download(ready.audioId,"audio/wav"),audio);
      assert.doesNotMatch(JSON.stringify(saved),/apiKey|synthetic-personal-test-only/);
      assert.equal(JSON.parse(saved.fields.audio_meta).voice,"marin");
      const cards=await api.request(localOwner,"/notes/"+saved.id+"/cards",isCardPage);
      assert.deepEqual(cards.items.map(c=>c.template_ord).sort(),mode==="both"?[1,3]:mode==="typing"?[3]:[1]);
      for(const card of cards.items){
        assert.equal(card.state,"new");
        const p=await api.request(localOwner,"/cards/"+card.id+"/presentation",isPresentation);
        assert.ok(JSON.stringify(p.front).includes(ready.imageId));
        assert.ok(JSON.stringify(p.back).includes(ready.audioId));
        assert.equal(JSON.stringify(p.front).includes(ready.audioId),card.template_ord===1);
        if(card.template_ord===3)assert.ok(JSON.stringify(p.front).includes("[…]"));
      }
    }
    assert.equal(f.sql().prepare("SELECT COUNT(*) n FROM notes").get()!.n,3);
    assert.equal(f.sql().prepare("SELECT COUNT(*) n FROM events").get()!.n,0);
  } finally { globalThis.fetch=originalFetch;f.close(); }
});

test("Personal reviewed illustration attachment is durable/idempotent and preserves all card schedules, history and previous media", async () => {
  const f=fixture(),api=f.open();
  try {
    const d=await deck(api),n=await note(api,d);const sql=f.sql(),image=approvedImage(),id=randomUUID();
    const before=JSON.stringify([sql.prepare("SELECT * FROM cards").all(),sql.prepare("SELECT * FROM events").all()]);
    const saved=await api.collection.attachIllustration(n.id,n.version,id,image);assert.equal(saved.version,n.version+1);assert.match(saved.fields.image,new RegExp(id));
    assert.deepEqual(await api.collection.download(id,"image/png"),image.bytes);
    assert.equal((await api.collection.attachIllustration(n.id,n.version,id,image)).version,saved.version);assert.equal(sql.prepare("SELECT count(*) n FROM media").get()!.n,1);
    const cards=await api.request(localOwner,`/notes/${n.id}/cards`,isCardPage);
    const preview=await api.request(localOwner,`/cards/${cards.items[0].id}/presentation`,isPresentation);assert.match(JSON.stringify(preview),new RegExp(id));
    const nextId=randomUUID();await assert.rejects(api.collection.attachIllustration(n.id,n.version,nextId,image));assert.equal(sql.prepare("SELECT count(*) n FROM media").get()!.n,1);
    const replacement=await api.collection.attachIllustration(n.id,saved.version,nextId,image);assert.equal(replacement.media.filter(m=>m.kind==="image").length,1);assert.equal(sql.prepare("SELECT count(*) n FROM media").get()!.n,2);
    assert.deepEqual(await api.collection.download(id,"image/png"),image.bytes);assert.equal((await api.collection.illustrationPreferences(nextId)).style,image.style);
    assert.equal(JSON.stringify([sql.prepare("SELECT * FROM cards").all(),sql.prepare("SELECT * FROM events").all()]),before);
    assert.doesNotMatch(JSON.stringify(sql.prepare("SELECT * FROM media").all()),/apiKey|Authorization|sk-test/);
    const reopened=f.reopen();assert.equal((await reopened.request(localOwner,`/notes/${n.id}`,isNote)).fields.image,replacement.fields.image);
  } finally {f.close();}
});

test("a Personal deck target takes priority in a parent session, for displayed and saved intervals", async()=>{
  const f=fixture(), api=f.open();
  try {
    const profile=await api.request(localOwner,"/me",isProfile);
    const saved=await write(api,"PATCH","/me",isProfile,{expected_version:profile.version,request_retention:0.925});
    const root=await deck(api), sub=await write(api,"POST","/decks",isDeck,{
      path:"English::Reading",daily_new_limit:15,request_retention:0.95});
    await note(api,sub);
    const q=await queue(api,root);
    const row=f.sql().prepare("SELECT memory FROM cards WHERE id=?").get(q.card!.id)!;
    const mem=JSON.parse(String(row.memory));
    const custom={...saved,request_retention:0.95};
    assert.deepEqual(q.card!.grade_options,reviewOptions(mem,f.now(),custom));
    const action=body(q);
    const receipt=await write(api,"POST","/reviews",isReceipt,action,action.review_id);
    assert.equal(receipt.due,reviewPlan(mem,4,f.now(),custom).next.due);
    assert.deepEqual(JSON.parse(String(f.sql().prepare("SELECT memory FROM cards WHERE id=?").get(q.card!.id)!.memory)),
      reviewPlan(mem,4,f.now(),custom).next);
    assert.equal((await api.request(localOwner,"/me",isProfile)).request_retention,0.925);
    assert.equal((await api.request(localOwner,"/decks/"+root.id,isDeck)).request_retention,null);
    assert.equal((await f.reopen().request(localOwner,"/decks/"+sub.id,isDeck)).request_retention,0.95);
  }finally{f.close();}
});

test("deck frequency follows stable IDs, validates inputs, and resets to the live profile", async()=>{
  const f=fixture(),api=f.open();
  try{
    const parent=await deck(api),d=await deck(api,"English::Reading",15);
    const other=await deck(api,"English::Other",10);
    await note(api,d);
    const old=()=>f.sql().prepare("SELECT * FROM cards ORDER BY id").all(), snapshot=old();
    for(const v of [0,1,"0.95",0.911,false])await assert.rejects(
      write(api,"PATCH","/decks/"+d.id,isDeck,{expected_version:d.version,request_retention:v}));
    const x=await write(api,"PATCH","/decks/"+d.id,isDeck,{expected_version:d.version,request_retention:0.95});
    await assert.rejects(write(api,"PATCH","/decks/"+d.id,isDeck,{expected_version:d.version,request_retention:null}));
    const y=await write(api,"PATCH","/decks/"+d.id,isDeck,{expected_version:x.version,path:"English::Texts"});
    assert.equal(y.request_retention,0.95);
    await write(api,"PATCH","/decks/"+parent.id,isDeck,{expected_version:parent.version,request_retention:0.875});
    assert.equal((await api.request(localOwner,"/decks/"+other.id,isDeck)).request_retention,null);
    assert.deepEqual(old(),snapshot);
    const z=await write(api,"PATCH","/decks/"+d.id,isDeck,{expected_version:y.version,request_retention:null});
    assert.equal(z.daily_new_limit,15);assert.equal(z.request_retention,null);
    const profile=await api.request(localOwner,"/me",isProfile);
    const updated=await write(api,"PATCH","/me",isProfile,{expected_version:profile.version,request_retention:0.85});
    const q=await queue(api,parent);
    assert.deepEqual(q.card!.grade_options,reviewOptions(freshMemory(f.now()),f.now(),updated));
    assert.deepEqual(old(),snapshot);
  }finally{f.close();}
});

test("reading remains selected after reopening an imported note without touching the study schedule", async () => {
  const f = fixture();
  let api = f.open();
  try {
    const parent = await deck(api);
    const entry = await write(api, "POST", "/notes", isNote, {
      deck_id: parent.id, note_type: "english_context",
      fields: { word:"row", meaning_ru:"ряд", transcription:"/rəʊ/", sentence:"Please take a seat in the front row." },
    });
    await write(api, "PATCH", "/notes/"+entry.id, isNote, {expected_version:entry.version,
      add_meaning:{ru:"ссора",example:"They often have a row about money."}});
    const db = f.sql(), asset = randomUUID(), key = "personal-senses:"+entry.id;
    const record = db.prepare("SELECT value FROM metadata WHERE key=?").get(key) as {value:string};
    const units=JSON.parse(record.value);
    units[0].reading={headword:"row",ipa:"/raʊ/",asset_id:asset};
    db.prepare("INSERT INTO media(id,mime) VALUES(?,?)").run(asset,"audio/wav");
    db.prepare("UPDATE notes SET media=? WHERE id=?").run(JSON.stringify([{id:asset,kind:"audio",field:"sense:0"}]),entry.id);
    db.prepare("UPDATE metadata SET value=? WHERE key=?").run(JSON.stringify(units),key);
    const previous=db.prepare("SELECT * FROM cards ORDER BY id").all();
    api=f.reopen();
    const list=await api.request(localOwner,"/notes/"+entry.id+"/cards",isCardPage);
    const id=list.items[2].id;
    const view=await api.request(localOwner,"/cards/"+id+"/presentation",isPresentation);
    const edit=await api.request(localOwner,"/notes/"+entry.id+"?study_card_id="+id,isNote);
    assert.equal(edit.fields.transcription,"/raʊ/");
    assert.ok(JSON.stringify(view.back).includes(asset));
    assert.ok(!JSON.stringify(view.front).includes(asset));
    const changed=await write(api,"PATCH","/notes/"+entry.id,isPresentation,{expected_version:edit.version,
      study_card_id:id, expected_card_version:list.items[2].version,fields:{transcription:"/raʊ/"}});
    assert.ok(JSON.stringify(changed.back).includes("raʊ"));
    const primary=await api.request(localOwner,"/notes/"+entry.id,isNote);
    assert.equal(primary.fields.transcription,"/rəʊ/");
    assert.deepEqual(f.sql().prepare("SELECT * FROM cards ORDER BY id").all(),previous);
  } finally { f.close(); }
});

test("ghost initials count letters and never disclose one-letter answers",()=>{
  for(const [word,n] of [["I",0],["go",0],["row",0],["read",1],["board",1],["rely on",1],["go away",1],["piss off",2],["remember",2],["get on with",2],["wonderful",2],["keep going",2],["experience",3],["a-b c",0],["a'bc de-fgh",2]] as const)
    assert.equal(hintCount(word),n);
  assert.equal(blankTarget("They have a row.","row"),"They have a […].");
  assert.equal(blankTarget("They have a quarrel.","row"),"");
  assert.equal(blankTarget("We rely entirely on evidence.","rely on"),"We […] entirely […] evidence.");
  assert.equal(blankTarget("I get on with them.","get on with"),"I […] them.");
  assert.equal(blankTarget("They put the meeting off.","put off"),"They […] the meeting […].");
  assert.equal(blankTarget("We rely entirely. On Monday we leave.","rely on"),"");
  assert.equal(blankTarget("We get breakfast.","get on with"),"");
});
test("automaticity respects the ten caps and Vocabulary first steps, including short relearning",async()=>{
  const profile=await profileForTest(),at=new Date("2026-12-30T10:00:00Z");
  assert.equal(initialScore(0,at.toISOString(),"2026-12-30","Europe/London"),0);
  assert.equal(initialScore(2,"2027-03-30T00:00:00Z","2026-12-30","Europe/London"),8);
  assert.equal(scoreAfter(10,4),10);assert.equal(scoreAfter(7,3),6);assert.equal(scoreAfter(10,1),1);
  for(const [i,n] of [1,2,3,4,5,7,8,9,10,12].entries()){
    const memory={...freshMemory(at),automaticity:i+1};
    const a=reviewPlan(memory,4,at,profile);
    assert.equal(a.next.scheduled_days,n);
    assert.equal(reviewOptions(memory,at,profile)[2].interval_seconds,n*86400);
  }
  let state={...freshMemory(at),automaticity:6};
  for(const n of [7,14,28,56,112,224,448,448]){
    const start=new Date(state.due);
    const a=reviewPlan(state,4,start,profile);
    assert.equal(a.next.scheduled_days,n);
    assert.equal(a.next.due,nextDay(start,n,profile.study_time_zone).toISOString());
    state={...a.next,automaticity:a.policy.score};
  }
  const next=reviewPlan(state,3,new Date(state.due),profile);
  assert.equal(next.next.automaticity,9);assert.ok(next.next.scheduled_days<=224);
  const failed=reviewPlan(state,1,new Date(state.due),profile);
  assert.equal(failed.next.automaticity,1);assert.equal(failed.next.scheduled_days,0);
  assert.equal(Date.parse(failed.next.due)-Date.parse(state.due),(profile.again_delay_minutes??10)*60000);
});
test("only two active card types, inherited hint controls, separate meanings, undo and restart",async()=>{
  const f=fixture();let api=f.open();
  try{
    const parent=await deck(api),d=await deck(api,"English::Travel");
    const n=await write(api,"POST","/notes",isNote,{deck_id:d.id,note_type:"english_context",fields:{
      word:"board",meaning_en:"a thin piece of wood",meaning_ru:"доска",sentence:"I cut a wooden <b>board</b>."}});
    const updated=await write(api,"PATCH","/notes/"+n.id,isNote,{expected_version:n.version,
      add_meaning:{ru:"совет, правление",example:"The board has seven members."}});
    await assert.rejects(write(api,"PATCH","/notes/"+n.id,isNote,{expected_version:updated.version,
      add_meaning:{ru:"правление",example:"The board holds meetings."}}));
    await assert.rejects(write(api,"PATCH","/notes/"+n.id,isNote,{expected_version:updated.version,
      add_meaning:{ru:"ссора",example:"They have a quarrel."}}));
    await write(api,"PATCH","/notes/"+n.id,isNote,{expected_version:updated.version,
      add_meaning:{ru:"садиться в транспорт",example:"We board the train."}});
    const path="/notes/"+n.id+"/cards";
    const list=(await api.request(localOwner,path,isCardPage)).items;
    assert.deepEqual(list.map(c=>c.template_ord),[1,3,3,3]);
    const view=(i:number)=>api.request(localOwner,"/cards/"+list[i].id+"/presentation",isPresentation);
    const front=await view(0);
    assert.ok(front.front.blocks.some(b=>b.role==="context"));
    assert.match(JSON.stringify(front.back),/правление/);
    const word=await api.request(localOwner,"/notes/"+n.id,isNote);
    assert.equal(word.meanings?.length,2);
    const timings=()=>JSON.stringify(f.sql().prepare("SELECT * FROM cards ORDER BY id").all());
    const beforeEdit=timings();
    await write(api,"PATCH","/notes/"+n.id,isNote,{expected_version:word.version,
      fields:{meaning_ru:"деревянная доска"},meanings:[{meaning_ru:"совет директоров"},{}]});
    assert.match(JSON.stringify((await view(0)).back),/совет директоров/);
    assert.match(JSON.stringify((await view(1)).front),/деревянная доска/);
    assert.match(JSON.stringify((await view(2)).front),/совет директоров/);
    assert.match(JSON.stringify((await view(3)).front),/садиться в транспорт/);
    assert.equal(timings(),beforeEdit);
    assert.equal((await view(1)).typing?.hints,true);
    const r=await write(api,"PATCH","/decks/"+parent.id,isDeck,{expected_version:parent.version,typing_hints:false});
    assert.equal((await view(1)).typing?.hints,false);
    await write(api,"PATCH","/decks/"+d.id,isDeck,{expected_version:d.version,typing_hints:true});
    assert.equal((await view(1)).typing?.hints,true);
    const profile=await api.request(localOwner,"/me",isProfile);
    await write(api,"PATCH","/me",isProfile,{expected_version:profile.version,typing_hints:false});
    assert.ok(r);assert.equal((await view(2)).typing?.hints,false);
    const target=await view(2);assert.equal(target.typing?.answer,"board");
    assert.doesNotMatch(JSON.stringify(target.front),/board/i);assert.match(JSON.stringify(target.front),/совет/);
    const rev=randomUUID();
    await write(api,"POST","/reviews",isReceipt,{review_id:rev,card_id:target.card_id,expected_version:target.card_version,
      expected_note_version:target.note_version,rating:4,typing:{answer:"board",give_up:false}},rev);
    api=f.reopen();
    assert.equal((await view(2)).automaticity,1);assert.equal((await view(0)).automaticity,0);
    assert.equal((await view(1)).automaticity,0);assert.equal((await view(3)).automaticity,0);
    await api.collection.undoReview({deck_id:d.id,include_children:true},rev);
    assert.equal((await view(2)).automaticity,0);
    const db=f.sql();
    for(const ord of [0,2])db.prepare("INSERT INTO cards(note_id,ord,state,due,memory) VALUES(?,?,0,?,?)").run(n.id,ord,f.now().toISOString(),JSON.stringify(freshMemory(f.now())));
    db.prepare("INSERT INTO decks(path,daily_new_limit) VALUES('Japanese',30)").run();
    assert.equal((await api.request(localOwner,path,isCardPage)).items.length,4);
    assert.equal((await queue(api,parent)).counters.new,4);
    assert.equal((await api.collection.studyProgress({deck_id:d.id,include_children:true})).new.total,1);
    const japanese=db.prepare("SELECT id FROM decks WHERE path='Japanese'").get()!;
    await assert.rejects(api.request(localOwner,"/decks/"+japanese.id,isDeck));
    assert.equal(db.prepare("SELECT count(*) n FROM cards").get()!.n,6);
  }finally{f.close();}
});
