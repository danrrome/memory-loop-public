import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile, mkdir, lstat, open } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProductPool, productDatabaseConfig } from "../database.mjs";
import { readProfile } from "../profile.mjs";
import { buildPresentation } from "../presentation.mjs";
import { buildPresentationCore } from "../presentation-core.mjs";
import { presentationAssets } from "../presentation-media.mjs";
import { japaneseStudyFields } from "../../japanese-study.mjs";
import { rowToFsrsCard } from "../../scheduler.mjs";
import { privateAssetBytes } from "../media.mjs";
import { readEnvironment } from "./activation.mjs";
import { readSchedulingSettings } from "../scheduling-settings.mjs";
import { personalPresentationNote } from "../../personal-note.mjs";

const ownerPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const localOwner = "memory-loop-personal";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const json = value => JSON.stringify(value);
const integer = value => { const n = Number(value); if (!Number.isSafeInteger(n) || n < 1) throw Error("PERSONAL_ID_OUT_OF_RANGE"); return n; };
export function personalFields(note) {
  const custom = JSON.parse(note.fields_json || "{}");
  const fields = Object.fromEntries(Object.entries(custom).map(([key, value]) => [key, typeof value === "string" ? value : json(value)]));
  for (const key of ["word", "transcription", "meaning_en", "meaning_ru", "sentence", "audio", "image", "source", "extra", "synonyms", "audio_meta"])
    fields[key] = note[key] || "";
  return fields;
}
export function personalMemory(row) {
  const card = rowToFsrsCard(row);
  for (const key of ["stability", "difficulty", "elapsed_days", "scheduled_days", "learning_steps", "reps", "lapses", "state"])
    if (!Number.isFinite(card[key])) throw Error("PERSONAL_INVALID_SCHEDULING_DATA");
  return { ...card, due: card.due.toISOString(), last_review: card.last_review?.toISOString() };
}
const day = (at, zone) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(at));
  return ["year", "month", "day"].map(key => parts.find(p => p.type === key).value).join("-");
};
async function fileHash(path) {
  const hash = createHash("sha256"); for await (const bytes of createReadStream(path)) hash.update(bytes); return hash.digest("hex");
}

/** One owner-scoped, repeatable-read export. It builds only SQLite/metadata;
 * immutable media stay in their production directory until the final transfer.
 * No auth sessions, provider secrets or other users are included. */
export async function preparePersonalExport(pool, { owner, subject, issuer, directory, mediaRoot = "/var/lib/memory-loop-production/media" }) {
  if (!ownerPattern.test(owner) || !ownerPattern.test(subject) ||
      !/^\/var\/lib\/memory-loop-production\/maintenance\/personal-transfer-[A-Za-z0-9-]+$/.test(directory)) throw Error("INVALID_PERSONAL_EXPORT_TARGET");
  if (await lstat(directory).catch(e => { if (e.code === "ENOENT") return null; throw e; })) throw Error("PERSONAL_EXPORT_ALREADY_EXISTS");
  await mkdir(directory, { mode: 0o700 });
  const library = join(directory, "library"); await mkdir(library, { mode: 0o700 });
  for (const name of ["media", "commits", "snapshots"]) await mkdir(join(library, name), { mode: 0o700 });
  const schema = JSON.parse(await readFile(new URL("../../personal-format-schema.json", import.meta.url), "utf8"));
  if (schema.format !== "memory-loop-personal-sqlite-schema" || schema.user_version !== 2) throw Error("PERSONAL_SCHEMA_CONTRACT_MISMATCH");
  const name = "state-000000000000-" + randomUUID() + ".sqlite", path = join(library, "snapshots", name);
  const db = new DatabaseSync(path), c = await pool.connect();
  let begun = false, complete = false;
  const libraryId = randomUUID(), head = { library_id: libraryId, sequence: 0, hash: "0".repeat(64) };
  const counts = { decks: 0, notes: 0, cards: 0, reviews: 0, media: 0 }, types = {}, media = [];
  try {
    await c.query("SELECT pg_advisory_lock(hashtext('product-backup'),hashtext('orphan-gc'))");
    await c.query("SELECT pg_advisory_lock_shared(hashtext('account-files'),hashtext($1))", [owner]);
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"); begun = true;
    const account = (await c.query("SELECT status,auth_subject,auth_issuer FROM product.users WHERE id=$1", [owner])).rows[0];
    if (account?.status !== "active" || account.auth_subject !== subject || account.auth_issuer !== issuer) throw Error("PERSONAL_EXPORT_OWNER_MISMATCH");
    const pending = Number((await c.query("SELECT count(*) n FROM product.notes WHERE user_id=$1 AND inactive_reason<>''", [owner])).rows[0].n);
    if (pending) throw Error("PERSONAL_EXPORT_PENDING_NOTES_REQUIRE_COMPLETION");
    for (const definition of schema.definitions) {
      if (!["table", "index"].includes(definition.type) || typeof definition.sql !== "string") throw Error("PERSONAL_SCHEMA_CONTRACT_MISMATCH");
      db.exec(definition.sql);
    }
    db.exec(`PRAGMA application_id=${schema.application_id}; PRAGMA user_version=2; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;`);
    const profile = { ...await readProfile(c, { userId: owner }), id: localOwner, onboarding_completed: true };
    const scheduling = await readSchedulingSettings(c, { userId: owner });
    if (scheduling.parameters.maximum_interval !== 36500 || scheduling.parameters.enable_fuzz !== true || scheduling.parameters.enable_short_term !== true ||
        json(scheduling.parameters.learning_steps) !== json(["1m", "10m"]) || json(scheduling.parameters.relearning_steps) !== json(["10m"]))
      throw Error("PERSONAL_CUSTOM_SCHEDULING_NOT_SUPPORTED");
    db.prepare("INSERT INTO metadata(key,value) VALUES('profile',?)").run(json(profile));
    db.prepare("INSERT INTO _library_private(key,value) VALUES('state',?)").run(json(head));
    for (const deck of (await c.query("SELECT id,path,version,daily_new_limit FROM product.decks WHERE user_id=$1 ORDER BY id", [owner])).rows) {
      db.prepare("INSERT INTO decks(id,path,version,daily_new_limit) VALUES(?,?,?,?)").run(integer(deck.id), deck.path, deck.version, deck.daily_new_limit); counts.decks++;
    }
    for (const asset of (await c.query("SELECT * FROM product.media_assets WHERE user_id=$1 ORDER BY id", [owner])).rows) {
      const bytes = await privateAssetBytes(mediaRoot, { userId: owner }, asset);
      const fileName = asset.id + ".bin", sourcePath = asset.legacy_path || asset.storage_key.slice(("private/" + owner + "/").length);
      db.prepare("INSERT INTO media(id,mime,file_name,sha256,byte_size,source_path,provenance) VALUES(?,?,?,?,?,?,?)").run(asset.id, asset.mime_type, fileName, asset.sha256, bytes.length, sourcePath, json(asset.provenance || {}));
      media.push({ source: asset.storage_key, target: "media/" + fileName, bytes: bytes.length, sha256: asset.sha256 }); counts.media++;
    }
    const presentationHash = createHash("sha256");
    await c.query(`DECLARE personal_notes NO SCROLL CURSOR FOR SELECT n.*,d.path AS presentation_deck_path FROM product.notes n JOIN product.decks d ON d.user_id=n.user_id AND d.id=n.deck_id WHERE n.user_id='${owner}' ORDER BY n.id`);
    while (true) {
      const batch = await c.query("FETCH 50 FROM personal_notes"); if (!batch.rowCount) break;
      for (const note of batch.rows) {
        const fields = personalFields(note), custom = JSON.parse(note.fields_json || "{}");
        const study = note.note_type === "japanese_kiku" ? japaneseStudyFields(custom) : {};
        const rendering = { _source_fields_json: note.fields_json, StudyWord: study.StudyWord || "", StudySentence: study.StudySentence || "" };
        const refs = (await c.query("SELECT asset_id::text AS id,role AS kind,role AS field FROM product.note_media WHERE user_id=$1 AND note_id=$2 ORDER BY asset_id", [owner, note.id])).rows;
        db.prepare("INSERT INTO notes(id,deck_id,version,note_type,fields,word,media,rendering,source_guid) VALUES(?,?,?,?,?,?,?,?,?)").run(integer(note.id), integer(note.deck_id), note.version, note.note_type, json(fields), note.word, json(refs), json(rendering), note.source_guid);
        const assets = await presentationAssets(c, { userId: owner }, note.id);
        for (const card of (await c.query("SELECT * FROM product.cards WHERE user_id=$1 AND note_id=$2 ORDER BY template_ord,id", [owner, note.id])).rows) {
          const original = buildPresentation(card, note, assets);
          const portable = buildPresentationCore(card, personalPresentationNote(fields, note.note_type, note.version, note.presentation_deck_path, rendering), assets);
          if (json(original) !== json(portable)) throw Error("PERSONAL_PRESENTATION_PARITY_MISMATCH");
          presentationHash.update(json(original) + "\n"); types[original.template_key] = (types[original.template_key] || 0) + 1;
          const memory = personalMemory(card);
          db.prepare("INSERT INTO cards(id,note_id,version,ord,state,due,memory) VALUES(?,?,?,?,?,?,?)").run(integer(card.id), integer(card.note_id), card.version, card.template_ord, card.state, memory.due, json(memory)); counts.cards++;
        }
        counts.notes++;
      }
    }
    const reviews = await c.query(`SELECT r.*,s.note_id,s.occurred_at,s.template_ord FROM product.review_log r LEFT JOIN product.statistics_events s ON s.user_id=r.user_id AND s.review_id=r.id WHERE r.user_id=$1 ORDER BY r.id`, [owner]);
    for (const review of reviews.rows) {
      const noteId = review.note_id || (await c.query("SELECT note_id FROM product.cards WHERE user_id=$1 AND id=$2", [owner, review.card_id])).rows[0]?.note_id;
      if (!noteId) throw Error("PERSONAL_REVIEW_NOTE_LINK_MISSING");
      const deck = db.prepare("SELECT deck_id FROM notes WHERE id=?").get(integer(noteId));
      // Historical events can outlive a deleted note. Keep the original row in
      // detail and its identity even when it no longer contributes to quotas.
      db.prepare("INSERT INTO events(id,card_id,note_id,deck_id,day,state_before,rating,at,detail) VALUES(?,?,?,?,?,?,?,?,?)").run("service-review-" + review.id, integer(review.card_id), integer(noteId), deck ? Number(deck.deck_id) : 0,
        day(review.reviewed_at, profile.study_time_zone), review.state_before, review.rating, new Date(review.reviewed_at).toISOString(), json(review)); counts.reviews++;
    }
    if (db.prepare("PRAGMA foreign_key_check").all().length) throw Error("PERSONAL_EXPORT_FOREIGN_KEY_MISMATCH");
    if (db.prepare("SELECT count(*) n FROM notes n,json_each(n.media) r LEFT JOIN media m ON m.id=json_extract(r.value,'$.id') WHERE m.id IS NULL").get().n)
      throw Error("PERSONAL_EXPORT_MEDIA_LINK_MISSING");
    db.exec("COMMIT; PRAGMA journal_mode=DELETE;");
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") throw Error("PERSONAL_EXPORT_DATABASE_INVALID");
    await c.query("COMMIT"); begun = false;
    db.close();
    const stat = await lstat(path), database = { name, bytes: stat.size, sha256: await fileHash(path) };
    const header = { format: "memory-loop-personal-library", version: 1, id: libraryId, sqlite_schema: 2, created_at: new Date().toISOString(),
      source: { edition: "service", owner, counts, templates: types, presentation_sha256: presentationHash.digest("hex") } };
    await writeFile(join(library, "snapshots", "checkpoint-000000000000-" + randomUUID() + ".json"), json({ format: "memory-loop-personal-checkpoint", version: 1, cursor: head, database }), { mode: 0o600 });
    await writeFile(join(library, "library.json"), json(header), { mode: 0o600 });
    await writeFile(join(directory, "media-map.json"), json({ format: "memory-loop-personal-media-transfer", version: 1, owner, media_root: mediaRoot, media }), { mode: 0o600 });
    const result = { prepared: true, media_materialized: false, phone_transfer_performed: false, library, counts, templates: types, database,
      source_account_verified: true, scheduling_preserved: true, all_presentations_matched: true };
    await writeFile(join(directory, "verified.json"), json(result), { mode: 0o600 }); complete = true;
    return result;
  } finally {
    if (begun) await c.query("ROLLBACK").catch(() => {});
    if (!complete) { try { db.close(); } catch {} }
    await c.query("SELECT pg_advisory_unlock_all()").catch(() => {}); c.release();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let pool;
  try {
    const [command, owner, directory, ...extra] = process.argv.slice(2);
    if (command !== "prepare" || extra.length) throw Error("INVALID_PERSONAL_EXPORT_ARGUMENTS");
    const connection = productDatabaseConfig();
    if (connection.database !== "memory_loop_production" || connection.user !== "ml_production_backup" || !["127.0.0.1", "localhost"].includes(connection.host)) throw Error("PERSONAL_EXPORT_DATABASE_MISMATCH");
    const api = await readEnvironment("/etc/memory-loop-production/api.env");
    if (api.PRODUCT_WRITE_MODE !== "owner") throw Error("OWNER_TRANSFER_REQUIRED");
    pool = createProductPool();
    const result = await preparePersonalExport(pool, { owner, directory, subject: api.PRODUCT_OWNER_AUTH_SUBJECT, issuer: api.SUPABASE_URL + "/auth/v1" });
    console.log(json(result));
  } catch (error) {
    console.error(json({ ok: false, code: /^[A-Z0-9_]+$/.test(error.message) ? error.message : "PERSONAL_EXPORT_FAILED" })); process.exitCode = 1;
  } finally { await pool?.end(); }
}
