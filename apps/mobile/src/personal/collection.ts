import { canIllustrate, checkStudyText, type CardMode, type ReadyCard } from "./card-creation";
import { voiceModel, voiceName } from "./cloud-pronunciation";
import { assertPronunciation } from "./pronunciation-wave";
import type { SqlDriver, SqlValue } from "../cache/store";
import { ProductApiFailure, type MutationIntent } from "../api/authenticated-client";
import type { ProductProfile } from "../auth/session-api";
import type { Note, CardSummary } from "../notes/types";
import type { Deck, Counters } from "../product/decks";
import { validReviewRetention } from "../product/preferences";
import { isQueue, studyPath, type StudyQueue, type StudyCard, type StudyScope } from "../study/types";
import type { ReviewBody, ReviewReceipt } from "../study/review-action";
import type { PortablePresentationAsset } from "../../../../src/product/presentation-core.mjs";
import { reviewOptions, reviewPlan } from "./automaticity";
import { dateKey, freshMemory, nextDay, type Memory } from "./scheduler";
import { imageField, meaningImage } from "./meaning-images";
import { localPresentation, localTyping, normalizeAnswer, plain } from "./presentation";
import { reverseClueLeaks, validateVocabularyHint } from "../../../../src/vocabulary-hint.mjs";
import { personalQuality } from "./ai-quality";
import { createFields, editableKeys } from "../notes/draft";
import { studyRendering } from "../study/card-edit";
import { fieldsForMeaning } from "./pronunciation";
import type { PersonalSuggestion } from "./ai-types";
import { localStatistics } from "./statistics";
import { readStudyProgress, studyPriority } from "./study-progress";
import { prepareStudyModes, selectSenses, appendSenses, readSenses, senseKey, usableExample, sameSense, initialKey, deckHintKey } from "./meanings";
import { activeCard, activeEvent, activeDeck, isTyping, firstSenseOrd, reservedPath } from "./active-cards";
import { markStudyStarted, planRollback, applyRollback, type RollbackState } from "./schedule-rollback";
import { lastReviewId, readUndoPoint, rememberGrade, restoreGrade } from "./review-undo";
import { messages } from "../locales/messages";
import { fitImage, requireSmallImage } from "./image-limit";
import { assertIllustration, type PersonalIllustration } from "./image-generation";
import { imageMarkForCard, listImageReplacements, replacementKey, writeImageMark } from "./image-replacements";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export const localOwner = "memory-loop-personal";
export const initialProfile: ProductProfile = {
  id: localOwner, version: 1, onboarding_completed: true, display_name: "Personal",
  interface_language: "ru", translation_language: "ru", study_languages: ["en"],
  study_time_zone: "Europe/London", again_delay_minutes: 10, request_retention: 0.9,
};
type DeckRow = { id: number; path: string; version: number; daily_new_limit: number };
type NoteRow = { id: number; deck_id: number; version: number; note_type: Note["note_type"]; fields: string; word: string; media: string; rendering: string };
type CardRow = { id: number; note_id: number; version: number; ord: number; state: number; due: string; memory: string; deck_id: number };
type AvailableCard = Omit<CardRow, "memory">;
type MediaRow = { id: string; mime: string; source_path: string | null; provenance: string };
export type LocalMedia = {
  write(id: string, bytes: Uint8Array, mime: string): Promise<void | { file_name: string; sha256: string; byte_size: number }>;
  read(id: string): Promise<Uint8Array>;
};
const fail = (code = "INVALID_REQUEST"): never => { throw new ProductApiFailure(code); };
const id = (v: unknown) => { if (!/^[1-9]\d*$/.test(String(v))) fail(); return String(v); };
const limit = (v: unknown) => { if (!Number.isSafeInteger(v) || Number(v) < 0 || Number(v) > 10000) fail(); return Number(v); };
const states = ["new", "learning", "review", "relearning"] as const;
// Stable IDs preserve preferences across renames and moves. Public metadata
// is already in the folder journal, so older databases need no migration.
const retentionKey = (deckId: number) => "personal-deck-retention:" + deckId;

// Both a fresh collection and the durable library use this one schema.
// Device folder grants and journal cursors live in a separate private table.
export async function initializeLocalSchema(db: SqlDriver) {
    const version = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
    if ((version?.user_version ?? 0) > 2) throw Error("PERSONAL_SCHEMA_NEWER");
    await db.execAsync(`PRAGMA foreign_keys=ON;
      PRAGMA journal_mode=WAL;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS decks(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT NULL COLLATE NOCASE UNIQUE,version INTEGER NOT NULL DEFAULT 1,daily_new_limit INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT,deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,version INTEGER NOT NULL DEFAULT 1,note_type TEXT NOT NULL,fields TEXT NOT NULL,word TEXT NOT NULL,media TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY AUTOINCREMENT,note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,version INTEGER NOT NULL DEFAULT 1,ord INTEGER NOT NULL,state INTEGER NOT NULL,due TEXT NOT NULL,memory TEXT NOT NULL,UNIQUE(note_id,ord));
      CREATE INDEX IF NOT EXISTS cards_due ON cards(state,due);
      CREATE INDEX IF NOT EXISTS notes_deck ON notes(deck_id);
      CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,card_id INTEGER NOT NULL,note_id INTEGER NOT NULL,deck_id INTEGER NOT NULL,day TEXT NOT NULL,state_before INTEGER NOT NULL,rating INTEGER NOT NULL,at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_day ON events(day,note_id,card_id);
      CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,mime TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS _library_private(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      COMMIT;`);
    const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(media)");
    for (const [name, type] of [["file_name", "TEXT"], ["sha256", "TEXT"], ["byte_size", "INTEGER"], ["source_path", "TEXT"], ["provenance", "TEXT NOT NULL DEFAULT '{}'"]]) {
      if (!columns.some(c => c.name === name)) await db.execAsync(`ALTER TABLE media ADD COLUMN ${name} ${type}`);
    }
    const noteColumns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(notes)");
    if (!noteColumns.some(c => c.name === "rendering")) await db.execAsync("ALTER TABLE notes ADD COLUMN rendering TEXT NOT NULL DEFAULT '{}'");
    if (!noteColumns.some(c => c.name === "source_guid")) await db.execAsync("ALTER TABLE notes ADD COLUMN source_guid TEXT");
    const eventColumns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(events)");
    if (!eventColumns.some(c => c.name === "detail")) await db.execAsync("ALTER TABLE events ADD COLUMN detail TEXT NOT NULL DEFAULT '{}'");
    await db.execAsync("PRAGMA application_id=0x4d4c5031; PRAGMA user_version=2;");
    await db.runAsync("INSERT OR IGNORE INTO metadata(key,value) VALUES('profile',?)", JSON.stringify(initialProfile));
}

/** The collection owns its SQLite connection. Every operation is queued and
 * commits its data and receipt together, so a retry cannot grade a card twice.
 * There is deliberately no fetch, server session, or provider key in this layer. */
export class LocalCollection {
  private tail: Promise<unknown> = Promise.resolve();
  private initialized = false;
  constructor(private db: SqlDriver, private media: LocalMedia, private clock = () => new Date()) {}
  private async initialize() {
    if (this.initialized) return;
    await initializeLocalSchema(this.db);
    await prepareStudyModes(this.db, this.clock(), await this.profile());
    this.initialized = true;
  }
  private async profile(): Promise<ProductProfile> {
    const row = await this.db.getFirstAsync<{ value: string }>("SELECT value FROM metadata WHERE key='profile'");
    return JSON.parse(row!.value);
  }
  async open() { await this.request("/me"); }
  /** Read only tiny preference records. Older collections may have just the
   * original single style. Trim, deduplicate and bound the list to eight. */
  private async savedIllustrationStyles() {
    const rows = await this.db.getAllAsync<{key:string;value:string}>(
      "SELECT key,value FROM metadata WHERE key IN ('personal-image-style','personal-image-styles')");
    const preferred = rows.find(row=>row.key==="personal-image-style")?.value || "";
    let stored: unknown = [];
    try { stored = JSON.parse(rows.find(row=>row.key==="personal-image-styles")?.value || "[]"); } catch {}
    const values: unknown[] = [preferred,...(Array.isArray(stored) ? stored : [])];
    return [...new Set(values.filter((v): v is string=>typeof v==="string" && !!v.trim() && v.length<=4000).map(v=>v.trim()))].slice(0,8);
  }
  /** Run inside a write transaction so selection and history commit together. */
  private async rememberIllustrationStyle(style: string) {
    const selected = style.trim(), previous = await this.savedIllustrationStyles();
    const styles = [selected,...previous.filter(value=>value!==selected)].slice(0,8);
    await this.db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES('personal-image-style',?)",selected);
    await this.db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES('personal-image-styles',?)",JSON.stringify(styles));
    return styles;
  }
  /** Use the same serialized queue as grading. Even a read first replays
   * any folder change whose local commit was interrupted. Empty transactions
   * do not write a journal file. */
  private transaction<T>(work: () => Promise<T>, protectSchedule = false) {
    const operation = async () => {
      await this.initialize();
      if (protectSchedule) {
        // A file checkpoint must be taken before BEGIN, while this queue
        // still excludes grades and all other writes on the connection.
        const driver = this.db as SqlDriver & { protectSchedule?: () => Promise<void> };
        if (!driver.protectSchedule) throw Error("ROLLBACK_BACKUP_UNAVAILABLE");
        await driver.protectSchedule();
      }
      await this.db.execAsync("BEGIN IMMEDIATE");
      try {
        const result = await work();
        await this.db.execAsync("COMMIT"); return result;
      } catch (error) { await this.db.execAsync("ROLLBACK"); throw error; }
    };
    const next = this.tail.then(operation,operation); this.tail = next.catch(()=>{}); return next;
  }
  async saveIllustrationStyle(style: string) {
    if (typeof style!=="string" || !style.trim() || style.length>4000) fail();
    return this.transaction(() => this.rememberIllustrationStyle(style));
  }
  imageMark(cardId: string, assetId: string) {
    return this.transaction(() => imageMarkForCard(this.db, id(cardId), assetId));
  }
  setImageMark(noteId: string, assetId: string, marked: boolean) {
    return this.transaction(() => writeImageMark(this.db, id(noteId), assetId, marked));
  }
  imageReplacements() {
    return this.transaction(() => listImageReplacements(this.db));
  }
  async illustrationPreferences(mediaId?: string) {
    await this.tail; await this.initialize();
    const styles = await this.savedIllustrationStyles();
    const media = mediaId ? await this.db.getFirstAsync<{mime:string;provenance:string}>("SELECT mime,provenance FROM media WHERE id=?",mediaId) : null;
    let style = ""; try { style = JSON.parse(media?.provenance || "{}").style || ""; } catch {}
    return { style: styles[0] || style, styles, mime: media?.mime || "" };
  }
  /** Only the local reviewed generator calls this method. Store immutable media
   * before publishing the new note reference, in the durable transaction queue.
   * An uncertain retry reuses its asset ID; it never buys another generation. */
  async attachIllustration(noteId: string, version: number, assetId: string, image: PersonalIllustration, senseIndex?: number): Promise<Note> {
    const operation = async () => {
      await this.initialize(); requireSmallImage(image.bytes); assertIllustration(image.bytes,image.mime);
      if (!/^[a-f0-9-]{36}$/.test(assetId) || !image.style.trim() || image.style.length > 4000 ||
          ![image.review?.depicts_meaning,image.review?.follows_style,image.review?.no_written_answer].every(v=>v===true)) fail();
      const hash = bytesToHex(sha256(image.bytes)), tag = `<img src="${assetId}">`;
      await this.db.execAsync("BEGIN IMMEDIATE");
      try {
        const n = await this.note(noteId), fields = JSON.parse(n.fields);
        const previous = await this.db.getFirstAsync<{ sha256: string }>("SELECT sha256 FROM media WHERE id=?", assetId);
        const field=imageField(senseIndex);
        if(senseIndex!==undefined && !(await readSenses(this.db,n.id))[senseIndex])fail("STALE_VERSION");
        if (meaningImage(this.noteDto(n),senseIndex)?.id === assetId && previous?.sha256 === hash) { await this.db.execAsync("COMMIT"); return this.noteDto(n); }
        if (n.note_type !== "english_context" || n.version !== version || previous || !canIllustrate((await this.deck(String(n.deck_id))).path)) fail("STALE_VERSION");
        const stored = await this.media.write(assetId, image.bytes, image.mime || "image/png");
        if (stored && (stored.sha256 !== hash || stored.byte_size !== image.bytes.length)) fail("INVALID_RESPONSE");
        const provenance = { source: "generated", model: image.model, style: image.style, review: image.review, sources: image.sources || [] };
        await this.db.runAsync("INSERT INTO media(id,mime,file_name,sha256,byte_size,source_path,provenance) VALUES(?,?,?,?,?,?,?)",
          assetId, image.mime || "image/png", stored?.file_name ?? null, hash, image.bytes.length, assetId, JSON.stringify(provenance));
        const refs = JSON.parse(n.media).filter((ref: {kind:string;field:string})=>!(ref.kind==="image" && ref.field===field));
        refs.push({id:assetId,kind:"image",field});
        await this.db.runAsync("UPDATE notes SET fields=?,media=?,version=version+1 WHERE id=?",
          senseIndex===undefined ? JSON.stringify({...fields,image:tag}) : n.fields, JSON.stringify(refs), n.id);
        // Only a confirmed attachment resolves a mark. A failed save rolls
        // back both the image reference and the removal of the mark.
        await this.db.runAsync("DELETE FROM metadata WHERE key=?", replacementKey(noteId,senseIndex));
        await this.rememberIllustrationStyle(image.style);
        const result = this.noteDto(await this.note(noteId));
        await this.db.execAsync("COMMIT"); return result;
      } catch (error) { await this.db.execAsync("ROLLBACK"); throw error; }
    };
    const next = this.tail.then(operation,operation); this.tail = next.catch(()=>{}); return next;
  }
  // One primary meaning has one immutable pair of assets. Both directions
  // share the note but receive separate fresh scheduling rows.
  private async insertEnglish(deckId: string, fields: Record<string,string>, refs: unknown[],
    rendering: object, at: Date, mode?: CardMode) {
    await this.db.runAsync("INSERT INTO notes(deck_id,note_type,fields,word,media,rendering) VALUES(?,?,?,?,?,?)",
      id(deckId), "english_context", JSON.stringify(fields), plain(fields.word || fields.Expression || fields.Question),
      JSON.stringify(refs), JSON.stringify(rendering));
    const row = await this.db.getFirstAsync<NoteRow>("SELECT * FROM notes WHERE id=last_insert_rowid()");
    if (!row) return fail("INVALID_RESPONSE");
    await this.db.runAsync("INSERT INTO metadata(key,value) VALUES(?,?)", "note-created:" + row.id, at.toISOString());
    const ords = mode === "typing" ? [3] : mode === "recognition" ? [1] : [1, 3];
    for (const ord of ords) await this.db.runAsync("INSERT INTO cards(note_id,ord,state,due,memory) VALUES(?,?,0,?,?)",
      row.id, ord, at.toISOString(), JSON.stringify(freshMemory(at)));
    // Only the legacy detailed editor expands extra dictionary senses.
    // The illustrated example and voice describe the reviewed sense alone.
    if (!mode) await appendSenses(this.db,row.id,[],selectSenses(fields),at);
    return this.noteDto(row);
  }

  // This entry point is local only. Public note requests cannot supply a
  // review marker or claim an arbitrary local file as generated content.
  saveCreatedCard(job: ReadyCard, edits: Record<string,string> = {}): Promise<Note> {
    return this.transaction(async () => {
      const { id: key, audioId, imageId, suggestion, input, audio, image } = job;
      const ids = [key, audioId, imageId];
      if (ids.some(value => !/^[a-f0-9-]{36}$/.test(value)) || new Set(ids).size !== ids.length ||
          input.deckId !== suggestion.deck_id || !["recognition","typing","both"].includes(input.mode) ||
          !image.style || image.style !== input.style.trim() || image.style.length > 4000 ||
          ![image.review?.depicts_meaning,image.review?.follows_style,image.review?.no_written_answer].every(v=>v===true)) fail();
      checkStudyText(suggestion);
      // Manual edits are distinct from the original AI approval. Never
      // accept media, metadata or an approval stamp in the field patch.
      if (Object.keys(edits).some(k=>!editableKeys("english_context").includes(k))) fail();
      const changed=Object.keys(edits).length>0;
      requireSmallImage(image.bytes);
      assertIllustration(image.bytes, image.mime);
      assertPronunciation(audio);
      const pictureHash = bytesToHex(sha256(image.bytes)), soundHash = bytesToHex(sha256(audio));
      const fingerprint = bytesToHex(sha256(utf8ToBytes(JSON.stringify([input, suggestion.canonical, imageId, audioId, pictureHash, soundHash, edits]))));
      const receiptKey = "created-card:" + key;
      const receipt = await this.db.getFirstAsync<{fingerprint:string;value:string}>("SELECT fingerprint,value FROM receipts WHERE key=?", receiptKey);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) return fail("STALE_VERSION");
        return this.noteDto(await this.note(receipt.value));
      }
      if (!canIllustrate((await this.deck(input.deckId)).path)) return fail();
      const { fields_json, ...approved } = suggestion.canonical;
      const voice = { provider: "OpenAI", model: voiceModel, voice: voiceName, accent: "British RP", synthetic: true, status: "found" };
      const fields = this.fields({ ...approved, HintEN: plain(approved.hint_en), ...edits,
        image: '<img src="' + imageId + '">', audio: "[sound:" + audioId + "]", audio_meta: JSON.stringify(voice) });
      if (!plain(fields.meaning_ru).trim() || !plain(fields.meaning_en).trim() || !localTyping(fields).promptHtml) fail();
      // Write and verify both immutable files before the folder journal
      // publishes any reference. A retry uses the same IDs and checksums.
      const store = async (asset: string, bytes: Uint8Array, mime: string, hash: string, metadata: object) => {
        const file = await this.media.write(asset, bytes, mime);
        if (file && (file.sha256 !== hash || file.byte_size !== bytes.length)) fail("INVALID_RESPONSE");
        await this.db.runAsync("INSERT INTO media(id,mime,file_name,sha256,byte_size,source_path,provenance) VALUES(?,?,?,?,?,?,?)",
          asset, mime, file?.file_name ?? null, hash, bytes.length, asset, JSON.stringify({source:"generated",...metadata}));
      };
      await store(imageId, image.bytes, image.mime || "image/png", pictureHash, {model:image.model, style:image.style, review:image.review, sources:image.sources || []});
      await store(audioId, audio, "audio/wav", soundHash, voice);
      const note = await this.insertEnglish(input.deckId, fields,
        [{id:imageId,kind:"image",field:"image"},{id:audioId,kind:"audio",field:"audio"}],
        changed ? {} : { _source_fields_json: fields_json }, this.clock(), input.mode);
      await this.rememberIllustrationStyle(image.style);
      await this.db.runAsync("INSERT INTO receipts(key,fingerprint,value) VALUES(?,?,?)", receiptKey, fingerprint, note.id);
      return note;
    });
  }

  async storeReviewedSuggestion(suggestion: PersonalSuggestion) {
    // This method is called by the local assistant after independent review,
    // never by the public JSON route. Only a matching stored result can be used.
    const operation = async () => {
      await this.initialize();
      personalQuality.assertReviewedVocabulary(suggestion.canonical);
      if (!/^[a-f0-9-]{36}$/.test(suggestion.id)) fail();
      await this.deck(suggestion.deck_id);
      await this.db.execAsync("BEGIN IMMEDIATE");
      try {
        await this.db.runAsync("INSERT INTO metadata(key,value) VALUES(?,?)", "personal-ai:" + suggestion.id, JSON.stringify(suggestion));
        await this.db.execAsync("COMMIT");
      } catch (error) { await this.db.execAsync("ROLLBACK"); throw error; }
    };
    const next = this.tail.then(operation, operation);
    this.tail = next.catch(() => {});
    return next;
  }
  async request(path: string, intent?: MutationIntent, upload?: { bytes: Uint8Array; mime: string }): Promise<unknown> {
    const operation = async () => {
      await this.initialize();
      // Compress before building the local retry receipt. Retries compare
      // the identical stored representation, never an oversized source.
      if (path==="/media" && intent?.method==="POST" && upload?.mime.startsWith("image/")) {
        upload=await fitImage(upload.bytes,upload.mime);
      }
      const url = new URL(path, "https://local.invalid");
      if (!path.startsWith("/") || url.origin !== "https://local.invalid" || path.includes("..") || url.hash) fail();
      const at = this.clock();
      // BEGIN IMMEDIATE prevents an export's consistent read snapshot from
      // interleaving with the update of a card, its history, and its receipt.
      await this.db.execAsync("BEGIN IMMEDIATE");
      try {
        const fingerprint = JSON.stringify([intent?.method, path, intent?.body ?? null, upload?.mime ?? null, upload?.bytes.length ?? null]);
        if (intent) {
          if (!/^[0-9a-f-]{36}$/.test(intent.key) || intent.path !== path) fail();
          const old = await this.db.getFirstAsync<{ fingerprint: string; value: string }>("SELECT fingerprint,value FROM receipts WHERE key=?", intent.key);
          if (old) {
            if (old.fingerprint !== fingerprint) fail("IDEMPOTENCY_CONFLICT");
            const result = JSON.parse(old.value);
            if (result.undone) fail("STALE_VERSION");
            if (upload) {
              const bytes = await this.media.read(intent.key);
              const expected=upload.bytes;
              if (bytes.length !== expected.length || bytes.some((b, i) => b !== expected[i])) fail("IDEMPOTENCY_CONFLICT");
            }
            await this.db.execAsync("COMMIT");
            return result.deleted ? undefined : url.pathname === "/reviews" ? { ...result.data, replayed: true } : result.data;
          }
        }
        const value = await this.route(url, intent, at, upload);
        if (intent) await this.db.runAsync("INSERT INTO receipts(key,fingerprint,value) VALUES(?,?,?)", intent.key, fingerprint, JSON.stringify({ data: value, deleted: value === undefined }));
        await this.db.execAsync("COMMIT");
        return value;
      } catch (e) { await this.db.execAsync("ROLLBACK"); throw e; }
    };
    const next = this.tail.then(operation, operation);
    this.tail = next.catch(() => {});
    return next;
  }
  private async deck(deckId: string): Promise<DeckRow> {
    const row = await this.db.getFirstAsync<DeckRow>("SELECT d.* FROM decks d WHERE d.id=? AND "+activeDeck, id(deckId));
    return row || fail("NOT_FOUND");
  }
  private async note(noteId: string): Promise<NoteRow> {
    return await this.db.getFirstAsync<NoteRow>("SELECT * FROM notes WHERE id=? AND note_type='english_context'", id(noteId)) || fail("NOT_FOUND");
  }
  private noteDto(row: NoteRow): Note {
    const fields = JSON.parse(row.fields) as Record<string, string>;
    return { id: String(row.id), deck_id: String(row.deck_id), version: row.version, note_type: row.note_type, fields, display_fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, plain(v)])), media: JSON.parse(row.media) };
  }
  private async card(cardId: string): Promise<CardRow> {
    return await this.db.getFirstAsync<CardRow>("SELECT c.*,n.deck_id FROM cards c JOIN notes n ON n.id=c.note_id WHERE c.id=? AND "+activeCard, id(cardId)) || fail("NOT_FOUND");
  }
  // First scores are separate from old memory so undo can still compare an
  // existing grade byte for byte. New grades carry the score inside memory.
  private async memory(row:CardRow):Promise<Memory> {
    const m=JSON.parse(row.memory) as Memory;
    if(m.automaticity===undefined) {
      const old = row.state ? await this.db.getFirstAsync<{value:string}>("SELECT value FROM metadata WHERE key=?",initialKey(row.id)) : null;
      m.automaticity = Number(old?.value ?? (row.state ? 1 : 0));
    }
    return m;
  }
  private async hintOverride(deckId:number) {
    const row=await this.db.getFirstAsync<{value:string}>("SELECT value FROM metadata WHERE key=?",deckHintKey(deckId));
    return row ? row.value==="1" : null;
  }
  private async setHints(deckId:number,value:unknown) {
    if(value===undefined)return;
    if(value===null)await this.db.runAsync("DELETE FROM metadata WHERE key=?",deckHintKey(deckId));
    else if(typeof value==="boolean")await this.db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)",deckHintKey(deckId),value?"1":"0");
    else fail();
  }
  private async hintsEnabled(deck:DeckRow) {
    const profile=await this.profile();
    if(profile.typing_hints===false)return false;
    // An explicit branch setting governs its descendants until a child
    // chooses its own value. The global off switch always takes precedence.
    const override=await this.db.getFirstAsync<{value:string}>(
      "SELECT m.value FROM decks d JOIN metadata m ON m.key='personal-typing-hints:'||d.id "+
      "WHERE d.id=? OR substr(lower(?),1,length(d.path)+2)=lower(d.path)||'::' ORDER BY length(d.path) DESC LIMIT 1",deck.id,deck.path);
    return override?.value!=="0";
  }
  private async presentation(row: CardRow) {
    const stored = await this.note(String(row.note_id)), note = this.noteDto(stored), deck = await this.deck(note.deck_id);
    const assets: PortablePresentationAsset[] = [];
    for (const ref of note.media) {
      const m = await this.db.getFirstAsync<MediaRow>("SELECT * FROM media WHERE id=?", ref.id);
      if (m) {
        if (ref.kind === "image" ? !/^image\/(png|jpeg|webp|gif)$/.test(m.mime) : !/^audio\/(mpeg|ogg|wav|flac)$/.test(m.mime)) continue;
        let generated = false; try { generated = JSON.parse(m.provenance || "{}").source === "generated"; } catch {}
        assets.push({ id: m.id, kind: ref.kind, mime_type: m.mime, path: m.source_path || m.id, ...(generated ? { ai_generated: true } : {}) });
      }
    }
    const units=await readSenses(this.db,row.note_id);
    const specific=row.ord>=firstSenseOrd ? units[row.ord-firstSenseOrd] : undefined;
    if(row.ord>=firstSenseOrd && !specific)fail("NOT_FOUND");
    const result = localPresentation({ id: String(row.id), version: row.version, ord: isTyping(row.ord)?3:1 },
      note, deck.path, assets, JSON.parse(stored.rendering || "{}"), {units,specific});
    result.automaticity=(await this.memory(row)).automaticity;
    if(result.typing)result.typing.hints=await this.hintsEnabled(deck);
    return result;
  }
  private async scope(url: URL) {
    const deckId = url.searchParams.get("deck_id");
    if (!deckId) return { clause: "1=1", values: [] as SqlValue[] };
    const deck = await this.deck(deckId);
    return url.searchParams.get("include_children") === "false"
      ? { clause: "n.deck_id=?", values: [deck.id] as SqlValue[] }
      : { clause: "n.deck_id IN(SELECT id FROM decks WHERE id=? OR substr(lower(path),1,?)=?)", values: [deck.id, deck.path.length + 2, deck.path.toLowerCase() + "::"] as SqlValue[] };
  }
  // Calculate the daily allowance once per child deck. The previous query
  // counted today's answers again for each unseen card in the collection.
  private async candidates(url: URL, at: Date, p: ProductProfile, skip?: AvailableCard) {
    const filter = await this.scope(url), day = dateKey(at,p.study_time_zone);
    const values:SqlValue[]=[day,skip?.state===0 ? skip.deck_id : -1,...filter.values,day];
    if(skip)values.push(skip.note_id);
    const sql=`WITH used AS (
      SELECT en.deck_id, count(DISTINCT e.card_id) AS taken
      FROM events e JOIN notes en ON en.id=e.note_id
      WHERE e.day=? AND e.state_before=0 AND ${activeEvent} GROUP BY en.deck_id
    ), candidates AS (
      SELECT c.id,c.note_id,c.version,c.ord,c.state,c.due,n.deck_id,d.path,
        d.daily_new_limit-coalesce(u.taken,0)-(d.id=?) AS slots
      FROM cards c JOIN notes n ON n.id=c.note_id JOIN decks d ON d.id=n.deck_id
      LEFT JOIN used u ON u.deck_id=n.deck_id
      WHERE ${activeCard} AND ${filter.clause}
      AND NOT EXISTS(SELECT 1 FROM events e WHERE ${activeEvent} AND e.note_id=c.note_id AND e.card_id<>c.id AND e.day=?)
      ${skip ? "AND c.note_id<>?" : ""}
    ), eligible AS (SELECT * FROM candidates WHERE state<>0 OR slots>0)`;
    return {sql,values};
  }
  // A grade or undo must still validate the exact card shown. This query
  // cannot substitute another random sibling for the requested card.
  private async eligibleCard(url: URL, at: Date, p:ProductProfile, cardId:number){
    const {sql,values}=await this.candidates(url,at,p);
    return this.db.getFirstAsync<AvailableCard>(sql+" SELECT * FROM eligible WHERE id=? AND due<=?",...values,cardId,at.toISOString());
  }
  // Return one small aggregate per deck and, for a study request, one
  // candidate. Never send thousands of unused card objects to the phone UI.
  private async selection(url:URL,at:Date,p:ProductProfile,options:{skip?:AvailableCard;preferred?:number;onlyCounts?:boolean}={}){
    const {sql,values}=await this.candidates(url,at,p,options.skip);
    const rows=await this.db.getAllAsync<{deck_id:number;path:string;fresh:number;learning:number;reviews:number;selected:number|null;stage:number|null}>(sql+`,
      ready AS (SELECT * FROM eligible WHERE due<=?)
      SELECT deck_id,path,min(sum(state=0),max(0,slots)) fresh,
        sum(state IN (1,3)) learning,sum(state=2) reviews,NULL selected,NULL stage
      FROM ready GROUP BY deck_id
      ${options.onlyCounts ? "" : `UNION ALL SELECT deck_id,path,0,0,0,id,state FROM (
        SELECT c.* FROM ready c ORDER BY ${options.preferred===undefined?"":"(c.id=?) DESC,"}
          ${studyPriority},CASE WHEN c.state=0 THEN random() END,c.due,c.id LIMIT 1)`}`,
      ...values,at.toISOString(),...(options.preferred===undefined?[]:[options.preferred]));
    const pick=rows.find(row=>row.selected!==null);
    const counts=(path?:string)=>{
      const total:Counters={new:0,learn:0,due:0};
      for(const r of rows){
        if(path!==undefined && r.path!==path && !r.path.toLowerCase().startsWith(path.toLowerCase()+"::"))continue;
        total.new+=r.fresh; total.learn+=r.learning; total.due+=r.reviews;
      }
      return total;
    };
    return {id:pick?.selected,state:pick?.stage,counts};
  }
  // This read shares the collection queue and sees only committed events.
  // It does not participate in grade submission or block showing the front.
  studyProgress(scope: StudyScope) {
    return this.transaction(async () => {
      const filter = await this.scope(new URL(studyPath(scope), "https://local.invalid"));
      const profile = await this.profile();
      return readStudyProgress(this.db, filter, this.clock(), profile.study_time_zone);
    });
  }
  // Only the real study controller records entry. Read-only requests for
  // diagnostics, previews and deck counts cannot consume a missed day.
  startStudy(scope: StudyScope) {
    return this.transaction(async () => {
      const url = new URL(studyPath(scope), "https://local.invalid");
      const q = await this.studyQueue(url, this.clock());
      if (!isQueue(q)) fail("INVALID_RESPONSE");
      if (q.card) await markStudyStarted(this.db, q.study_date);
      // A reopened study screen has no in-memory history. Prepare one
      // read-only preview while opening so a later undo needs no lookup.
      if (q.undo_review_id) {
        try {
          const point = await readUndoPoint(this.db, q.undo_review_id);
          if (point) {
            const current = await this.card(String(point.card));
            if (current.version === point.version && current.note_id === point.note &&
                current.deck_id === point.deck && point.day === q.study_date) {
              const before = { ...current, memory: point.memory, state: point.state,
                due: point.due, version: point.version + 1 };
              const undoPreview = await this.studyCard(before, await this.profile(), this.clock());
              return { ...q, undoPreview };
            }
          }
        } catch { /* An unavailable preview must not block study or the real undo. */ }
      }
      return q;
    });
  }
  private async studyQueue(url: URL, at: Date) {
    const queue = await this.queue(url, at);
    const undo_review_id = await lastReviewId(this.db, await this.scope(url), queue.study_date);
    return undo_review_id ? { ...queue, undo_review_id } : queue;
  }
  rollbackPreview(pending: () => Promise<boolean>): Promise<RollbackState> {
    return this.transaction(async () =>
      (await planRollback(this.db, this.clock(), (await this.profile()).study_time_zone, pending)).preview);
  }
  // Coalesce taps before the preflight read. Otherwise two callers can
  // both see the old plan and the second might checkpoint the new state.
  private rollbackInFlight?: { token: string; result: Promise<RollbackState> };
  async rollbackSchedule(token: string, pending: () => Promise<boolean>): Promise<RollbackState> {
    if (this.rollbackInFlight) return this.rollbackInFlight.token === token
      ? this.rollbackInFlight.result : {status:"changed"};
    const result = this.confirmRollback(token, pending);
    this.rollbackInFlight = {token, result};
    try { return await result; }
    finally { this.rollbackInFlight = undefined; }
  }
  private async confirmRollback(token: string, pending: () => Promise<boolean>): Promise<RollbackState> {
    // Reject late taps before doing any backup work. Confirmation is checked
    // again inside the protected write in case a review arrived meanwhile.
    const current = await this.rollbackPreview(pending);
    if (current.status !== "ready") return current;
    if (current.token !== token) return { status: "changed" };
    return this.transaction(async () =>
      applyRollback(this.db, this.clock, (await this.profile()).study_time_zone, token, pending), true);
  }
  async undoReview(scope: StudyScope, reviewId: string): Promise<StudyQueue> {
    return this.transaction(async () => {
      const at = this.clock(), profile = await this.profile();
      const url = new URL(studyPath(scope), "https://local.invalid");
      const restored = await restoreGrade(this.db, await this.scope(url), dateKey(at, profile.study_time_zone), reviewId);
      // Undo may free a daily slot or unbury siblings. Recompute the counts,
      // but bring back the exact template instead of drawing a random sibling.
      const selected=await this.selection(url,at,profile,{preferred:restored});
      if(selected.id!==restored)fail("CONFLICT");
      return this.question(restored,profile,at,selected.counts());
    });
  }
  private async deckRetention(deckId: number) {
    const row = await this.db.getFirstAsync<{value:string}>("SELECT value FROM metadata WHERE key=?", retentionKey(deckId));
    if (!row) return null;
    const target = Number(row.value);
    return validReviewRetention(target) ? target : fail("INVALID_RESPONSE");
  }
  private async setDeckRetention(deckId: number, target: unknown) {
    if (target === undefined) return; // A rename or a limit-only edit keeps the override.
    if (target === null) {
      await this.db.runAsync("DELETE FROM metadata WHERE key=?",retentionKey(deckId));
      return;
    }
    if (!validReviewRetention(target)) fail();
    await this.db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", retentionKey(deckId), String(target));
  }
  // The same calculation drives the buttons and the actual grade. Always
  // use the note's deck, even for a question prepared from a parent queue.
  private async schedulingProfile(profile: ProductProfile, deckId: number): Promise<ProductProfile> {
    const target = await this.deckRetention(deckId);
    return target === null ? profile : { ...profile, request_retention: target };
  }
  private async deckDto(row: DeckRow, at: Date, children = true, totals?:Counters): Promise<Deck> {
    const url=new URL(`https://local.invalid/study/next?deck_id=${row.id}&include_children=${children}`);
    const counters=totals ?? (await this.selection(url,at,await this.profile(),{onlyCounts:true})).counts();
    return { ...row, id:String(row.id), typing_hints:await this.hintOverride(row.id), request_retention:await this.deckRetention(row.id), counters };
  }
  // A deadline belongs only to the in-memory preview for this
  // collection and disappears with the preview, without changing any files.
  private priorityChanges = new WeakMap<StudyQueue, number>();
  previewStillEligible(queue: StudyQueue) {
    return this.clock().getTime() < (this.priorityChanges.get(queue) ?? Infinity);
  }
  /** Every grade moves the current card into the future and buries its
   * siblings. Only a new card consumes a slot in its own deck. Project
   * those facts without writing a grade or guessing the next review date. */
  prepareNext(scope: StudyScope, current: StudyCard) {
    return this.transaction(async () => {
      const at = this.clock(), p = await this.profile();
      const url = new URL(studyPath(scope), "https://local.invalid");
      const active=await this.eligibleCard(url,at,p,Number(id(current.id)));
      if(!active || active.version!==current.version || String(active.note_id)!==current.note_id)return null;
      const pick=await this.selection(url,at,p,{skip:active});
      if(!pick.id)return null;
      const candidate=await this.question(pick.id,p,at,pick.counts());
      // A review can become due while a learner is reading the previous
      // question. Expire lower-priority previews only, never a visible card.
      if (pick.state !== 2) {
        const filter = await this.scope(url);
        const deadline = await this.db.getFirstAsync<{ due: string | null }>(`
          SELECT min(c.due) AS due FROM cards c JOIN notes n ON n.id=c.note_id
          WHERE ${activeCard} AND ${filter.clause} AND c.note_id<>? AND c.due>? AND c.due<?
            AND ${studyPriority} < ?
            AND NOT EXISTS (SELECT 1 FROM events e WHERE ${activeEvent} AND e.day=? AND e.note_id=c.note_id AND e.card_id<>c.id)`,
          ...filter.values, active.note_id, at.toISOString(), nextDay(at,1,p.study_time_zone).toISOString(),
          pick.state === 0 ? 2 : 1, candidate.study_date);
        if (deadline?.due) this.priorityChanges.set(candidate, Date.parse(deadline.due));
      }
      return candidate;
    });
  }
  isCurrentStudyDay(queue: StudyQueue) {
    return queue.study_date === dateKey(this.clock(), queue.study_time_zone);
  }
  private async studyCard(c: CardRow, p: ProductProfile, at: Date): Promise<StudyCard> {
    const presentation = await this.presentation(c);
    return { id: String(c.id), version: c.version, note_id: String(c.note_id), note_version: presentation.note_version, state: states[c.state], template_key: presentation.template_key, presentation, grade_options: reviewOptions({...JSON.parse(c.memory),automaticity:presentation.automaticity}, at, await this.schedulingProfile(p,c.deck_id)) };
  }
  private async question(cardId:number, p:ProductProfile, at:Date, counters:Counters):Promise<StudyQueue>{
    const card=await this.studyCard(await this.card(String(cardId)),p,at);
    return {review_continuation:true,card,server_time:at.toISOString(),study_date:dateKey(at,p.study_time_zone),study_time_zone:p.study_time_zone,counters,empty_reason:null,next_due_at:null};
  }
  private async queue(url:URL,at:Date):Promise<StudyQueue>{
    const p=await this.profile(), pick=await this.selection(url,at,p);
    if(pick.id)return this.question(pick.id,p,at,pick.counts());
    const filter=await this.scope(url), {sql,values}=await this.candidates(url,at,p);
    const future=await this.db.getFirstAsync<{due:string|null}>(sql+" SELECT min(due) due FROM eligible",...values);
    const total = await this.db.getFirstAsync<{ n: number }>(`SELECT count(*) n FROM cards c JOIN notes n ON n.id=c.note_id WHERE ${activeCard} AND ${filter.clause}`, ...filter.values);
    let nextDue = future?.due ?? null;
    const quota = await this.db.getFirstAsync<{ n: number }>(`SELECT count(*) n FROM cards c JOIN notes n ON n.id=c.note_id WHERE ${activeCard} AND ${filter.clause} AND c.state=0`, ...filter.values);
    const reason = !total!.n ? "finished" : nextDue ? "learning_wait" : quota!.n ? "daily_limit" : "siblings_buried";
    if (!nextDue && total!.n) nextDue = nextDay(at, 1, p.study_time_zone).toISOString();
    return { review_continuation: true, card: null, server_time: at.toISOString(), study_date: dateKey(at, p.study_time_zone), study_time_zone: p.study_time_zone, counters: { new: 0, learn: 0, due: 0 }, empty_reason: reason, next_due_at: nextDue };
  }
  private fields(value: unknown, existing: Record<string, string> = {}) {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail();
    const f = value as Record<string, unknown>;
    if (Object.keys(f).length > 40 || Object.values(f).some(v => typeof v !== "string" || v.length > 16384)) fail();
    const result = { ...existing, ...f } as Record<string, string>;
    if (!plain(result.word || result.Expression || result.Question).trim() || plain(result.word || result.Expression || result.Question).length > 200) fail();
    if (!normalizeAnswer(result.word || result.Expression || result.Question)) fail();
    if (result.word) {
      try { if (result.HintEN?.trim()) validateVocabularyHint({ word: plain(result.word) }, plain(result.HintEN)); }
      catch { fail(); }
      if (reverseClueLeaks(plain(result.word), plain(result.meaning_ru)).length) fail();
    }
    return result;
  }
  private async route(url: URL, intent: MutationIntent | undefined, at: Date, upload?: { bytes: Uint8Array; mime: string }): Promise<unknown> {
    const path = url.pathname, method = intent?.method || "GET", body = (intent?.body || {}) as Record<string, any>;
    const expected = (version: number, v: unknown = body.expected_version) => { if (v !== version) fail("STALE_VERSION"); };
    if (path === "/me") {
      const p = await this.profile();
      if (method === "GET") return p;
      if (method !== "PATCH") fail();
      expected(p.version);
      const allowed = ["typing_hints","display_name", "interface_language", "translation_language", "study_languages", "study_time_zone", "again_delay_minutes", "request_retention", "onboarding_completed"];
      if (Object.keys(body).some(k => ![...allowed, "expected_version"].includes(k))) fail();
      const next = { ...p, ...Object.fromEntries(allowed.filter(k => k in body).map(k => [k, body[k]])), version: p.version + 1 } as ProductProfile;
      try { new Intl.DateTimeFormat("en", { timeZone: next.study_time_zone }); } catch { fail(); }
      if ((next.typing_hints !== undefined && typeof next.typing_hints !== "boolean") || !next.display_name.trim() || next.display_name.length > 80 || !["ru", "en"].includes(next.interface_language) || !["ru", "en"].includes(next.translation_language) || !Array.isArray(next.study_languages) || !next.study_languages.length || next.study_languages.some(l => !["en", "ja"].includes(l)) || ![0.85, 0.875, 0.9, 0.925, 0.95].includes(next.request_retention ?? 0.9) || !Number.isInteger(next.again_delay_minutes) || next.again_delay_minutes! < 1 || next.again_delay_minutes! > 1440) fail();
      await this.db.runAsync("UPDATE metadata SET value=? WHERE key='profile'", JSON.stringify(next));
      return next;
    }
    if (path === "/statistics" && method === "GET") {
      const filter = await this.scope(url), p = await this.profile();
      const deckId = url.searchParams.get("deck_id");
      return localStatistics(this.db, url.searchParams, filter, deckId ? (await this.deck(deckId)).path : messages(p.interface_language)("whole_collection_018a13"), at, p.study_time_zone);
    }
    if (path === "/decks" && method === "GET") {
      const rows = await this.db.getAllAsync<DeckRow>("SELECT d.* FROM decks d WHERE "+activeDeck+" ORDER BY d.id LIMIT 100 OFFSET ?", Number(url.searchParams.get("cursor") || 0));
      const all=await this.selection(new URL("https://local.invalid/study/next"),at,await this.profile(),{onlyCounts:true});
      return { items: await Promise.all(rows.map(d => this.deckDto(d, at,true,all.counts(d.path)))), next_cursor: rows.length === 100 ? String(Number(url.searchParams.get("cursor") || 0) + 100) : null };
    }
    if (path === "/decks" && method === "POST") {
      const name = String(body.path || "").trim();
      if (!name || reservedPath(name) || name.length > 512 || name.split("::").some(s => !s.trim() || s.length > 80) || /[\u0000-\u001f]/.test(name)) fail();
      const parent = name.split("::").slice(0, -1).join("::");
      if (parent && !await this.db.getFirstAsync("SELECT id FROM decks WHERE path=?", parent)) fail("NOT_FOUND");
      if (await this.db.getFirstAsync("SELECT id FROM decks WHERE path=?", name)) fail("CONFLICT");
      await this.db.runAsync("INSERT INTO decks(path,daily_new_limit) VALUES(?,?)", name, limit(body.daily_new_limit));
      const row = await this.db.getFirstAsync<DeckRow>("SELECT * FROM decks WHERE id=last_insert_rowid()");
      await this.setHints(row!.id,body.typing_hints);
      await this.setDeckRetention(row!.id, body.request_retention);
      return this.deckDto(row!, at);
    }
    const deckMatch = path.match(/^\/decks\/(\d+)$/);
    if (deckMatch) {
      const d = await this.deck(deckMatch[1]);
      if (method === "GET") return this.deckDto(d, at, url.searchParams.get("include_children") !== "false");
      expected(d.version, method === "DELETE" ? Number(url.searchParams.get("expected_version")) : body.expected_version);
      if (method === "DELETE") {
        const children = await this.db.getAllAsync<{ id: number }>("SELECT id FROM decks WHERE id=? OR substr(lower(path),1,?)=?", d.id, d.path.length + 2, d.path.toLowerCase() + "::");
        for (const child of children) {
          await this.setHints(child.id,null);
          await this.setDeckRetention(child.id, null);
          await this.db.runAsync("DELETE FROM decks WHERE id=?", child.id);
        }
        return undefined;
      }
      if (method !== "PATCH") fail();
      await this.setHints(d.id,body.typing_hints);
      await this.setDeckRetention(d.id, body.request_retention);
      // A frequency or daily-limit change is local to this one deck.
      // Do not change the versions or settings of unrelated descendants.
      if (body.path === undefined) {
        const daily = body.daily_new_limit === undefined ? d.daily_new_limit : limit(body.daily_new_limit);
        await this.db.runAsync("UPDATE decks SET daily_new_limit=?,version=version+1 WHERE id=?", daily, d.id);
        return this.deckDto(await this.deck(String(d.id)), at);
      }
      const renamed = String(body.path).trim();
      if (!renamed || reservedPath(renamed) || renamed.length > 512 || renamed.split("::").some(s => !s.trim() || s.length > 80) || /[\u0000-\u001f]/.test(renamed) || renamed.toLowerCase().startsWith(d.path.toLowerCase() + "::")) fail();
      const parent = renamed.split("::").slice(0, -1).join("::");
      if (parent && !await this.db.getFirstAsync("SELECT id FROM decks WHERE path=?", parent)) fail("NOT_FOUND");
      const children = await this.db.getAllAsync<DeckRow>("SELECT * FROM decks WHERE id=? OR substr(lower(path),1,?)=? ORDER BY length(path)", d.id, d.path.length + 2, d.path.toLowerCase() + "::");
      for (const child of children) {
        const nextPath = renamed + child.path.slice(d.path.length);
        const conflict = await this.db.getFirstAsync<{ id: number }>("SELECT id FROM decks WHERE path=? AND id<>?", nextPath, child.id);
        if (conflict) fail("CONFLICT");
      }
      for (const child of children) await this.db.runAsync("UPDATE decks SET path=?,version=version+1 WHERE id=?", renamed + child.path.slice(d.path.length), child.id);
      if (body.daily_new_limit !== undefined) await this.db.runAsync("UPDATE decks SET daily_new_limit=? WHERE id=?", limit(body.daily_new_limit), d.id);
      return this.deckDto(await this.deck(String(d.id)), at);
    }
    if (path === "/media" && method === "POST") {
      if (!upload || !/^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|flac))$/.test(upload.mime) || !upload.bytes.length || upload.bytes.length > (upload.mime.startsWith("image/") ? 8 : 64) * 1024 * 1024) fail();
      const mediaId = intent!.key;
      const stored = await this.media.write(mediaId, upload!.bytes, upload!.mime);
      await this.db.runAsync("INSERT INTO media(id,mime,file_name,sha256,byte_size,source_path,provenance) VALUES(?,?,?,?,?,?,?)", mediaId, upload!.mime, stored?.file_name ?? null, stored?.sha256 ?? null, stored?.byte_size ?? null, mediaId, JSON.stringify({ source: "local_upload" }));
      return { id: mediaId, mime_type: upload!.mime };
    }
    if (path === "/notes" && method === "POST") {
      await this.deck(id(body.deck_id));
      if (body.note_type !== "english_context") fail();
      let fields = this.fields(body.fields), rendering = {};
      const refs = body.media || [];
      if (!Array.isArray(refs) || refs.length > 16) fail();
      if (body.suggestion_job_id !== undefined) {
        if (typeof body.suggestion_job_id !== "string" || body.note_type !== "english_context") fail();
        const saved = await this.db.getFirstAsync<{ value: string }>("SELECT value FROM metadata WHERE key=?", "personal-ai:" + body.suggestion_job_id);
        if (!saved) return fail("STALE_VERSION");
        const suggestion = JSON.parse(saved.value) as PersonalSuggestion;
        const expected = { ...createFields(suggestion.fields), ...(suggestion.asset_id ? { image: `<img src="${suggestion.asset_id}">` } : {}) };
        if (suggestion.deck_id !== String(body.deck_id) || Object.keys(expected).length !== Object.keys(body.fields).length ||
            Object.entries(expected).some(([key,value]) => body.fields[key] !== value) ||
            (suggestion.asset_id ? refs.length !== 1 || refs[0]?.id !== suggestion.asset_id : refs.length !== 0)) fail("STALE_VERSION");
        personalQuality.assertReviewedVocabulary(suggestion.canonical);
        fields = this.fields({ ...Object.fromEntries(Object.entries(suggestion.canonical).filter(([key]) => key !== "fields_json")),
          HintEN: suggestion.fields.HintEN, ...(suggestion.asset_id ? { image: `<img src="${suggestion.asset_id}">` } : {}) });
        rendering = { _source_fields_json: suggestion.canonical.fields_json };
        await this.db.runAsync("DELETE FROM metadata WHERE key=?", "personal-ai:" + body.suggestion_job_id);
      }
      if (!Array.isArray(refs) || refs.length > 16) fail();
      for (const ref of refs) if (!ref || !["image", "audio"].includes(ref.kind) || typeof ref.field !== "string" || !await this.db.getFirstAsync("SELECT id FROM media WHERE id=?", String(ref.id))) fail();
      return this.insertEnglish(body.deck_id, fields, refs, rendering, at);
    }
    const noteMatch = path.match(/^\/notes\/(\d+)(\/cards)?$/);
    if (noteMatch) {
      const n = await this.note(noteMatch[1]);
      if (noteMatch[2]) return this.browser(new URL(`https://local.invalid/cards?note_id=${n.id}`));
      if (method === "GET") {
        const editing=url.searchParams.get("study_card_id");
        if(!editing){
          const note=this.noteDto(n);
          // Resolve only the main picture and word recording, never a
          // sentence clip or a different meaning's pronunciation.
          for (const kind of ["image","audio"] as const) {
            const ref=note.media.find(m=>m.kind===kind && note.fields[kind]?.includes(m.id));
            if(!ref)continue;
            const file=await this.db.getFirstAsync<{mime:string}>("SELECT mime FROM media WHERE id=?",ref.id);
            if(file?.mime.startsWith(kind+"/"))note.editorMedia={...note.editorMedia,[kind]:{id:ref.id,mime:file.mime}};
          }
          const senses=await readSenses(this.db,n.id);
          for(const index of senses.keys()){
            const ref=meaningImage(note,index);
            if(!ref)continue;
            const file=await this.db.getFirstAsync<{mime:string}>("SELECT mime FROM media WHERE id=?",ref.id);
            if(file?.mime.startsWith("image/")) {
              note.editorMedia ??= {};
              (note.editorMedia.meanings ??= {})[index]={id:ref.id,mime:file.mime};
            }
          }
          if(senses.length) note.meanings=senses.map(s=>({
            meaning_ru:s.ru,meaning_en:s.en,sentence:s.example,
            ...(s.reading ? {transcription:s.reading.ipa} : {}),
          }));
          return note;
        }
        const row=await this.card(id(editing));
        if(row.note_id!==n.id)fail("NOT_FOUND");
        if(row.ord<firstSenseOrd)return this.noteDto(n);
        const sense=(await readSenses(this.db,n.id))[row.ord-firstSenseOrd];
        if(!sense)fail("NOT_FOUND");
        // The editor must show the same transcription as this particular answer.
        const data=fieldsForMeaning(this.noteDto(n),sense);
        return this.noteDto({...n,fields:JSON.stringify(data)});
      }
      expected(n.version, method === "DELETE" ? Number(url.searchParams.get("expected_version")) : body.expected_version);
      if (method === "DELETE") {
        await this.db.runAsync("DELETE FROM metadata WHERE key=?", senseKey(n.id));
        await this.db.runAsync("DELETE FROM metadata WHERE key=? OR key GLOB ?", replacementKey(String(n.id)),replacementKey(String(n.id))+":*");
        await this.db.runAsync("DELETE FROM notes WHERE id=?", n.id);
        return undefined;
      }
      if (method !== "PATCH") fail();
      if (body.add_meaning) {
        const fields=JSON.parse(n.fields), senses=await readSenses(this.db,n.id);
        const ru=plain(body.add_meaning.ru),example=plain(body.add_meaning.example);
        const extra={ru,example,en:"",pos:""};
        if (!ru || !/[а-яё]/i.test(ru) || ru.length>512 || senses.length>=90 ||
            !usableExample(example,n.word) || reverseClueLeaks(n.word,ru).length ||
            [{...extra,ru:fields.meaning_ru},...senses].some(s=>sameSense(s,extra))) fail();
        await appendSenses(this.db,n.id,senses,[extra],at);
        await this.db.runAsync("UPDATE notes SET version=version+1 WHERE id=?",n.id);
        return this.noteDto(await this.note(String(n.id)));
      }
      // Rebuild this exact card before committing the edit. A failed render
      // rolls back the note instead of leaving the learner on an unusable card.
      // This path never changes scheduling rows, events or media attachments.
      if (body.study_card_id !== undefined) {
        const card = await this.card(id(body.study_card_id));
        if (card.note_id !== n.id || card.version !== body.expected_card_version) fail("STALE_VERSION");
        const keys = Object.keys(body.fields || {});
        if (!keys.length || keys.some(key => !editableKeys(n.note_type).includes(key)) || body.deck_id !== undefined) fail();
        // Editing one typing sense must never overwrite a different
        // meaning or silently move its repetition history.
        const senses=await readSenses(this.db,n.id);
        let edits=body.fields;
        if(card.ord>=firstSenseOrd){
          const index=card.ord-firstSenseOrd, old=senses[index];
          if(!old)fail("NOT_FOUND");
          const changes={...body.fields};
          const unit={...old,ru:plain(changes.meaning_ru??old.ru),en:plain(changes.meaning_en??old.en),example:plain(changes.sentence??old.example)};
          if(!unit.ru || reverseClueLeaks(n.word,unit.ru).length || !usableExample(unit.example,n.word))fail();
          // A spelling shared by several senses must keep the primary
          // transcription when the user edits an alternate reading.
          if (unit.reading && changes.transcription !== undefined) {
            const ipa = plain(changes.transcription).trim();
            if (!ipa || ipa.length > 180) fail();
            unit.reading = {...unit.reading, ipa};
            delete changes.transcription;
          }
          senses[index]=unit;
          await this.db.runAsync("UPDATE metadata SET value=? WHERE key=?",JSON.stringify(senses),senseKey(n.id));
          delete changes.meaning_ru;delete changes.meaning_en;delete changes.sentence;
          edits=changes;
        }
        const fields = this.fields(edits, JSON.parse(n.fields));
        if (n.note_type === "japanese_kiku" && (!plain(fields.Expression).trim() || plain(fields.Expression).length > 200)) fail();
        const rendering = studyRendering(n.rendering, edits, fields, n.note_type);
        await this.db.runAsync("UPDATE notes SET fields=?,word=?,rendering=?,version=version+1 WHERE id=?",
          JSON.stringify(fields), plain(fields.word || fields.Expression || fields.Question), rendering, n.id);
        return this.presentation(card);
      }
      const fields = body.fields ? this.fields(body.fields, JSON.parse(n.fields)) : JSON.parse(n.fields);
      // Patch all meanings in the same version-checked transaction. Keep
      // their order, audio IDs, learning rows and histories intact.
      if(body.meanings!==undefined){
        const senses=await readSenses(this.db,n.id);
        if(!Array.isArray(body.meanings)||body.meanings.length!==senses.length)fail();
        for(const [index,old] of senses.entries()){
          const edit=body.meanings[index];
          if(!edit || typeof edit!=="object" || Array.isArray(edit) ||
            Object.keys(edit).some(k=>!["meaning_ru","meaning_en","sentence","transcription"].includes(k)
              || typeof edit[k]!=="string" || edit[k].length>16384))fail();
          if(!Object.keys(edit).length && !body.fields?.word)continue;
          const ru=plain(edit.meaning_ru??old.ru),example=plain(edit.sentence??old.example);
          if(!ru.trim() || reverseClueLeaks(plain(fields.word),ru).length || !usableExample(example,plain(fields.word)))fail();
          const unit={...old,ru,example,en:plain(edit.meaning_en??old.en)};
          if(edit.transcription!==undefined){
            const ipa=plain(edit.transcription).trim();
            if(!unit.reading || !ipa || ipa.length>180)return fail();
            unit.reading={...unit.reading,ipa};
          }
          senses[index]=unit;
        }
        await this.db.runAsync("UPDATE metadata SET value=? WHERE key=?",JSON.stringify(senses),senseKey(n.id));
      }
      const deckId = body.deck_id === undefined ? String(n.deck_id) : id(body.deck_id);
      await this.deck(deckId);
      await this.db.runAsync("UPDATE notes SET deck_id=?,fields=?,word=?,rendering=?,version=version+1 WHERE id=?", deckId, JSON.stringify(fields), plain(fields.word || fields.Expression || fields.Question), body.fields ? "{}" : n.rendering, n.id);
      return this.noteDto(await this.note(String(n.id)));
    }
    if (path === "/cards" && method === "GET") return this.browser(url);
    const cardMatch = path.match(/^\/cards\/(\d+)\/presentation$/);
    if (cardMatch && method === "GET") return this.presentation(await this.card(cardMatch[1]));
    if (path === "/study/next" && method === "GET") return this.studyQueue(url, at);
    const reviewMatch = path.match(/^\/reviews\/([0-9a-f-]{36})$/);
    if (reviewMatch && method === "GET") {
      const old = await this.db.getFirstAsync<{ value: string }>("SELECT value FROM receipts WHERE key=?", reviewMatch[1]);
      const receipt = old && JSON.parse(old.value);
      return receipt && !receipt.undone ? { ...receipt.data, replayed: true } : fail("NOT_FOUND");
    }
    if (path === "/reviews" && method === "POST") return this.review(url, body as ReviewBody, at, intent!.key);
    if (path === "/jobs" && method === "GET") return { items: [], next_cursor: null };
    fail("NOT_FOUND");
  }
  private async browser(url: URL) {
    const filter = await this.scope(url), pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 30)));
    const cursor = Number(url.searchParams.get("cursor") || 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isInteger(pageSize)) fail();
    const rows = await this.db.getAllAsync<CardRow & { word: string; note_version: number }>(`SELECT c.*,n.deck_id,n.word,n.version note_version FROM cards c JOIN notes n ON n.id=c.note_id WHERE ${activeCard} AND ${filter.clause} AND c.id>? AND instr(lower(n.word),lower(?))>0 AND(? IS NULL OR n.id=?) ORDER BY c.id LIMIT ?`, ...filter.values, cursor, url.searchParams.get("q") || "", url.searchParams.get("note_id"), url.searchParams.get("note_id"), pageSize + 1);
    const items: CardSummary[] = await Promise.all(rows.slice(0,pageSize).map(async c => ({
      automaticity:(await this.memory(c)).automaticity,
      ...(isTyping(c.ord) ? {study_meaning:c.ord===3
        ? plain(this.noteDto(await this.note(String(c.note_id))).fields.meaning_ru)
        : (await readSenses(this.db,c.note_id))[c.ord-firstSenseOrd]?.ru} : {}), id: String(c.id), version: c.version, note_id: String(c.note_id), note_version: c.note_version, deck_id: String(c.deck_id), template_ord: isTyping(c.ord)?3:1, state: states[c.state], due: c.due, word: c.word })));
    return { items, next_cursor: rows.length > pageSize ? items.at(-1)!.id : null };
  }
  private async review(url: URL, body: ReviewBody, at: Date, key: string): Promise<ReviewReceipt> {
    if (body.review_id !== key || ![1, 3, 4].includes(body.rating)) fail();
    const c = await this.card(body.card_id), n = await this.note(String(c.note_id)), p = await this.profile();
    if (c.version !== body.expected_version || n.version !== body.expected_note_version) fail("STALE_VERSION");
    if (c.due > at.toISOString()) fail("CONFLICT");
    if(!await this.eligibleCard(new URL(`https://local.invalid/study/next?deck_id=${c.deck_id}&include_children=false`),at,p,c.id))fail("CONFLICT");
    if (isTyping(c.ord)) {
      if (!body.typing || body.rating !== (body.typing.give_up ? 1 : 4)) fail();
      if (!body.typing!.give_up && normalizeAnswer(body.typing!.answer) !== normalizeAnswer(localTyping(this.noteDto(n).fields).answer)) fail("WRONG_ANSWER");
    } else if (body.typing) fail();
    const {next,policy} = reviewPlan(await this.memory(c), body.rating, at, await this.schedulingProfile(p,c.deck_id));
    await rememberGrade(this.db, { id: key, card: c.id, note: n.id, deck: n.deck_id, version: c.version + 1,
      day: dateKey(at, p.study_time_zone), due: c.due, state: c.state, memory: c.memory });
    await this.db.runAsync("UPDATE cards SET memory=?,state=?,due=?,version=version+1 WHERE id=?", JSON.stringify(next), next.state, next.due, c.id);
    await this.db.runAsync("INSERT INTO events(id,card_id,note_id,deck_id,day,state_before,rating,at,detail) VALUES(?,?,?,?,?,?,?,?,?)", key, c.id, n.id, n.deck_id, dateKey(at, p.study_time_zone), c.state, body.rating, at.toISOString(), JSON.stringify({ before: JSON.parse(c.memory), after: next, policy, typing: body.typing ?? null }));
    // A successful answer is durable even if reading the next question fails.
    // The existing controller loads it separately after accepting this receipt.
    return { review_id: key, card_id: String(c.id), card_version: c.version + 1, automaticity:next.automaticity, answered_at: at.toISOString(), due: next.due, rating: body.rating, replayed: false };
  }
  async download(mediaId: string, mime: string) {
    await this.tail;
    await this.initialize();
    if (!/^[0-9a-f-]{36}$/.test(mediaId)) fail();
    if (!await this.db.getFirstAsync("SELECT id FROM media WHERE id=? AND mime=?", mediaId, mime)) fail("NOT_FOUND");
    return this.media.read(mediaId);
  }
}
