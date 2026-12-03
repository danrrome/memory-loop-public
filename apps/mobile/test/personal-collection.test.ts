import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LocalCollection, localOwner } from "../src/personal/collection";
import { PersonalClient } from "../src/personal/client";
import { isDeck, type Deck } from "../src/product/decks";
import { isNote, isCardPage, type Note } from "../src/notes/types";
import { isQueue, type StudyQueue } from "../src/study/types";
import { isReceipt, type ReviewBody } from "../src/study/review-action";
import { isProfile } from "../src/auth/session-api";
import { isPresentation } from "../src/cards/validate";
import type { SqlDriver, SqlValue } from "../src/cache/store";
import { dateKey, nextDay, schedule, freshMemory } from "../src/personal/scheduler";
import { localPresentation } from "../src/personal/presentation";
import { preparePersonalSuggestion } from "../src/personal/ai-assistant";
import { syntheticPersonalProvider } from "./fixtures/personal-ai-provider";
import { emptyDraft, createFields } from "../src/notes/draft";
import { personalQuality } from "../src/personal/ai-quality";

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
    assert.equal(f.sql().prepare("SELECT count(*) n FROM cards").get()!.n, 4);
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

test("local decks, notes, settings, all four templates and media survive reopening SQLite", async () => {
  const f = fixture(); let api = f.open();
  try {
    const d = await deck(api), n = await note(api, d);
    const p = await api.request(localOwner, "/me", isProfile);
    await write(api, "PATCH", "/me", isProfile, { expected_version: p.version, display_name: "Local learner", request_retention: 0.925 });
    const cards = await api.request(localOwner, `/notes/${n.id}/cards`, isCardPage);
    assert.equal(cards.items.length, 4);
    for (const c of cards.items) assert.ok(isPresentation(await api.request(localOwner, `/cards/${c.id}/presentation`, isPresentation)));
    const key = randomUUID(), bytes = new Uint8Array([137, 80, 78, 71]);
    const isAsset = (v: unknown): v is { id: string; mime_type: string } => !!v && typeof (v as any).id === "string";
    const asset = await api.request(localOwner, "/media", isAsset, { method: "POST", path: "/media", key }, { upload: bytes, uploadMime: "image/png" });
    api = f.reopen();
    assert.equal((await api.request(localOwner, "/me", isProfile)).display_name, "Local learner");
    assert.equal((await api.request(localOwner, `/notes/${n.id}`, isNote)).fields.word, "glow");
    assert.deepEqual(await api.download(localOwner, { asset_id: asset.id, mime_type: asset.mime_type }), bytes);
    assert.equal((await queue(api, d)).counters.new, 4);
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
    const a = await deck(api), b = await deck(api, "Japanese");
    const n = await note(api, a), other = await note(api, a, "shine");
    const before = f.sql().prepare("SELECT memory FROM cards WHERE note_id=? ORDER BY id").all(n.id);
    const moved = await write(api, "PATCH", "/notes/" + n.id, isNote, { expected_version: n.version, deck_id: b.id });
    assert.equal(moved.deck_id, b.id);
    assert.deepEqual(f.sql().prepare("SELECT memory FROM cards WHERE note_id=? ORDER BY id").all(n.id), before);
    await assert.rejects(write(api, "PATCH", "/notes/" + n.id, isNote, { expected_version: n.version, fields: { word: "wrong" } }), /STALE_VERSION/);
    await write(api, "DELETE", `/notes/${other.id}?expected_version=${other.version}`, (v): v is undefined => v === undefined);
    assert.equal(f.sql().prepare("SELECT count(*) n FROM cards").get()!.n, 4);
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

test("calendar scheduling matches Service at DST changes and all five retention choices", async () => {
  // Import the production pure scheduler at runtime, not an imitation of it.
  const source = "../../../src/product/study-scheduler.mjs";
  const { applyProductRating } = await import(source);
  for (const zone of ["Europe/London", "Asia/Tokyo"]) for (const retention of [0.85, 0.875, 0.9, 0.925, 0.95]) for (const state of [0, 1, 2, 3]) {
    const at = new Date("2026-10-25T00:30:00Z"), memory = { ...freshMemory(at), state, stability: state ? 8 : 0, difficulty: state ? 5 : 0, reps: state ? 4 : 0, last_review: state ? "2026-10-22T23:30:00Z" : undefined };
    const p = { ...await profileForTest(), study_time_zone: zone, request_retention: retention };
    for (const rating of [1, 3, 4] as const) {
      const local = schedule(memory, rating, at, p);
      const server = applyProductRating(memory, rating, at, { time_zone: zone, again_delay_minutes: 10, parameters: { request_retention: retention } }).card;
      assert.equal(local.due, server.due.toISOString()); assert.equal(local.stability, server.stability); assert.equal(local.difficulty, server.difficulty);
    }
  }
  assert.equal(dateKey(nextDay(new Date("2026-03-28T23:00:00Z"), 2, "Europe/London"), "Europe/London"), "2026-03-30");
});
async function profileForTest() { const { initialProfile } = await import("../src/personal/collection"); return initialProfile; }

test("manual English templates keep Service's block order, photo sides, IPA and Movie-only question source", async () => {
  const source = "../../../src/product/presentation.mjs";
  const { buildPresentation } = await import(source);
  const fields = { word: "glow", sentence: "The stars glow at night.", meaning_en: "To give light", meaning_ru: "Светиться", HintEN: "To give light", transcription: "/ɡləʊ/", extra: "A steady light.", source: "The Film", synonyms: "shine" };
  const imageId = randomUUID();
  const n: Note = { id: "1", version: 1, deck_id: "1", note_type: "english_context", fields, media: [] };
  for (const path of ["English::Movies::Film", "English::IELTS"]) for (const ord of [0, 1, 2, 3]) {
    const local = localPresentation({ id: "1", version: 1, ord }, n, path, [{ type: "image", asset_id: imageId, mime_type: "image/png" }]);
    const server = buildPresentation({ id: 1, version: 1, template_ord: ord }, { ...fields, version: 1, note_type: "english_context", fields_json: JSON.stringify(fields), presentation_deck_path: path }, [{ id: imageId, kind: "image", mime_type: "image/png", path: imageId }]);
    for (const side of ["front", "back"] as const) assert.deepEqual(local[side].blocks.map(b => b.role), server[side].blocks.map((b: any) => b.role));
    if (ord === 3) assert.equal(local.typing!.answer, server.typing.answer);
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
