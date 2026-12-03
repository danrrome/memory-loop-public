import { createHash } from "node:crypto";
import { enrichVocabularyNote } from "../src/ai.mjs";
import { db, updateNote } from "../src/database.mjs";
import {
  DICTIONARY_MARKER_START,
  mergeDictionaryDetails,
} from "../src/dictionary-details.mjs";

const argumentsSet = new Set(process.argv.slice(2));
const dryRun = argumentsSet.has("--dry-run");
const force = argumentsSet.has("--force");
const limit = numericArgument("--limit");
const noteId = numericArgument("--note-id");
const noteIds = idListArgument("--ids");
const delayMs = boundedNumericArgument("--delay-ms", notesDelayDefault(), 0, 10_000);

const conditions = [];
const parameters = [];
if (!force) {
  conditions.push("extra NOT LIKE ?");
  parameters.push(`%${DICTIONARY_MARKER_START}%`);
}
if (noteId) {
  conditions.push("id = ?");
  parameters.push(noteId);
}
if (noteIds.length) {
  conditions.push(`id IN (${noteIds.map(() => "?").join(", ")})`);
  parameters.push(...noteIds);
}
const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
const limitSql = limit ? "LIMIT ?" : "";
if (limit) parameters.push(limit);

const notes = db.prepare(`
  SELECT * FROM notes
  ${where}
  ORDER BY id
  ${limitSql}
`).all(...parameters);

const before = protectedState();
let updated = 0;
let failed = 0;
const failures = [];

console.log(JSON.stringify({ event: "start", dryRun, force, selected: notes.length }));
for (const [noteIndex, note] of notes.entries()) {
  try {
    const enrichment = await enrichVocabularyNote({
      word: note.word,
      sentence: note.sentence,
      source: note.source,
    });
    const fields = {
      transcription: enrichment.transcription || note.transcription,
      meaning_en: note.meaning_en || enrichment.meaning_en,
      meaning_ru: note.meaning_ru || enrichment.meaning_ru,
      extra: mergeDictionaryDetails(note.extra, enrichment.extra),
      synonyms: note.synonyms || enrichment.synonyms,
    };
    if (!dryRun) updateNote(note.id, fields);
    updated += 1;
    console.log(JSON.stringify({
      event: "note",
      id: note.id,
      word: plainText(note.word),
      mode: enrichment.mode,
      oewn: enrichment.sources.oewn,
      wiktionaryIpa: enrichment.sources.wiktionaryIpa,
      wiktionaryError: enrichment.sources.wiktionaryError,
      aiMade: enrichment.sources.aiMade,
      warning: enrichment.warning,
    }));
  } catch (error) {
    failed += 1;
    failures.push({ id: note.id, word: plainText(note.word), error: error.message });
    console.error(JSON.stringify({ event: "error", id: note.id, error: error.message }));
  }
  if (delayMs && noteIndex < notes.length - 1) await delay(delayMs);
}

const after = protectedState();
if (!dryRun) {
  for (const key of ["cards", "reviews", "cardFingerprint", "protectedNoteFingerprint"]) {
    if (before[key] !== after[key]) {
      throw new Error(`Protected FSRS/media state changed during dictionary backfill: ${key}`);
    }
  }
}

const structuredNotes = db.prepare(
  "SELECT COUNT(*) AS count FROM notes WHERE extra LIKE ?",
).get(`%${DICTIONARY_MARKER_START}%`).count;

console.log(JSON.stringify({
  event: "complete",
  dryRun,
  selected: notes.length,
  updated,
  failed,
  structuredNotes,
  protectedStateUnchanged: true,
  failures,
}, null, 2));

if (failed) process.exitCode = 2;

function protectedState() {
  return {
    cards: db.prepare("SELECT COUNT(*) AS count FROM cards").get().count,
    reviews: db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count,
    cardFingerprint: fingerprint(`
      SELECT id, note_id, template_ord, due, stability, difficulty, elapsed_days,
             scheduled_days, learning_steps, reps, lapses, state, last_review
      FROM cards ORDER BY id
    `),
    protectedNoteFingerprint: fingerprint(`
      SELECT id, deck_id, source_guid, sentence, audio, image, source, created_at
      FROM notes ORDER BY id
    `),
  };
}

function fingerprint(sql) {
  return createHash("sha256")
    .update(JSON.stringify(db.prepare(sql).all()))
    .digest("hex");
}

function numericArgument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a positive integer.`);
  return value;
}

function idListArgument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return [];
  const values = String(process.argv[index + 1] || "")
    .split(",")
    .map((value) => Number(value.trim()));
  if (!values.length || values.some((value) => !Number.isInteger(value) || value < 1)) {
    throw new RangeError(`${name} must be a comma-separated list of positive integers.`);
  }
  return [...new Set(values)];
}

function boundedNumericArgument(name, fallback, minimum, maximum) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

function notesDelayDefault() {
  return process.argv.includes("--note-id") ? 0 : 1200;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function plainText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .trim();
}
