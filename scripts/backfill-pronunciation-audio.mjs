import { createHash } from "node:crypto";
import { enrichVocabularyNote } from "../src/ai.mjs";
import { MEDIA_DIR, db, updateNoteAudio } from "../src/database.mjs";
import {
  acquirePronunciationAudio,
  audioMetadataJson,
} from "../src/pronunciation-audio.mjs";

const argumentsSet = new Set(process.argv.slice(2));
const dryRun = argumentsSet.has("--dry-run");
const noteId = numericArgument("--note-id");
const noteIds = idListArgument("--ids");
const limit = numericArgument("--limit");
const delayMs = boundedNumericArgument("--delay-ms", noteId ? 0 : 1200, 0, 10_000);

const conditions = [];
const parameters = [];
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
const summary = { uk: 0, other: 0, missing: 0, failed: 0 };
const failures = [];
console.log(JSON.stringify({ event: "start", dryRun, selected: notes.length }));

for (const [index, note] of notes.entries()) {
  try {
    const enrichment = await enrichVocabularyNote({
      word: note.word,
      sentence: note.sentence,
      source: note.source,
    });
    const pronunciation = await acquirePronunciationAudio({
      word: note.word,
      preferredQuery: enrichment.pronunciation_query,
      initialWiktionary: enrichment.pronunciation_wiktionary,
      mediaDirectory: MEDIA_DIR,
      download: !dryRun,
    });
    if (pronunciation.metadata.status === "error") {
      throw new Error(pronunciation.metadata.error || "Источник озвучки временно недоступен.");
    }

    const bucket = pronunciation.metadata.status === "missing"
      ? "missing"
      : pronunciation.metadata.isUk ? "uk" : "other";
    summary[bucket] += 1;
    if (!dryRun) {
      updateNoteAudio(note.id, {
        audio: pronunciation.audio,
        audioMeta: audioMetadataJson(pronunciation),
      });
    }
    console.log(JSON.stringify({
      event: "note",
      id: note.id,
      word: plainText(note.word),
      lookupTerm: pronunciation.metadata.lookupTerm,
      status: pronunciation.metadata.status,
      accent: pronunciation.metadata.accent || "",
      isUk: Boolean(pronunciation.metadata.isUk),
      filename: pronunciation.metadata.originalFilename || "",
    }));
  } catch (error) {
    summary.failed += 1;
    failures.push({ id: note.id, word: plainText(note.word), error: error.message });
    console.error(JSON.stringify({ event: "error", id: note.id, error: error.message }));
  }
  if (delayMs && index < notes.length - 1) await delay(delayMs);
}

const after = protectedState();
for (const key of ["cards", "reviews", "cardFingerprint", "protectedNoteFingerprint"]) {
  if (before[key] !== after[key]) {
    throw new Error(`Protected FSRS/note state changed during pronunciation backfill: ${key}`);
  }
}

console.log(JSON.stringify({
  event: "complete",
  dryRun,
  selected: notes.length,
  ...summary,
  protectedStateUnchanged: true,
  failures,
}, null, 2));

if (summary.failed) process.exitCode = 2;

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
      SELECT id, deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
             sentence, image, source, extra, synonyms, created_at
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

function plainText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .trim();
}

function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}
