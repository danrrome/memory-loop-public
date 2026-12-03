import { createHash } from "node:crypto";
import { aiIsConfigured, enrichVocabularyNote } from "../src/ai.mjs";
import { db, updateNote } from "../src/database.mjs";
import { mergeDictionaryDetails } from "../src/dictionary-details.mjs";

const argumentsSet = new Set(process.argv.slice(2));
const dryRun = argumentsSet.has("--dry-run");
const force = argumentsSet.has("--force");
const noteId = numericArgument("--note-id");
const deckPath = textArgument("--deck", "English::Movies");
const delayMs = boundedNumericArgument("--delay-ms", noteId ? 0 : 1200, 0, 10_000);

if (!aiIsConfigured()) {
  throw new Error("OPENAI_API_KEY обязателен для извлечения подтверждённых конструкций.");
}

const conditions = [
  "n.note_type = 'english_context'",
  "d.name = ?",
];
const parameters = [deckPath];
if (!force) conditions.push(`n.extra NOT LIKE '%data-dictionary-version="2"%'`);
if (noteId) {
  conditions.push("n.id = ?");
  parameters.push(noteId);
}

const notes = db.prepare(`
  SELECT n.*
  FROM notes n
  JOIN decks d ON d.id = n.deck_id
  WHERE ${conditions.join(" AND ")}
  ORDER BY n.id
`).all(...parameters);

const before = protectedState();
let updated = 0;
let failed = 0;
let totalPatterns = 0;
const failures = [];

console.log(JSON.stringify({ event: "start", dryRun, force, deckPath, selected: notes.length }));
for (const [noteIndex, note] of notes.entries()) {
  try {
    const enrichment = await enrichVocabularyNote({
      word: note.word,
      sentence: note.sentence,
      source: note.source,
    });
    if (!String(enrichment.mode).startsWith("openai+")) {
      throw new Error(enrichment.warning || "OpenAI не вернул структурированный результат.");
    }
    if (!enrichment.sources.usagePatternsAnalyzed) {
      throw new Error(enrichment.warning || "OpenAI не завершил разбор конструкций.");
    }
    const patterns = countOccurrences(enrichment.extra, 'class="dictionary-pattern"');
    const sourcedExamples = countOccurrences(enrichment.extra, 'class="dictionary-pattern-examples"');
    if (!dryRun) {
      updateNote(note.id, {
        extra: mergeDictionaryDetails(note.extra, enrichment.extra),
      });
    }
    updated += 1;
    totalPatterns += patterns;
    console.log(JSON.stringify({
      event: "note",
      id: note.id,
      word: plainText(note.word),
      mode: enrichment.mode,
      patterns,
      sourcedExampleGroups: sourcedExamples,
      usagePatternsAnalyzed: enrichment.sources.usagePatternsAnalyzed,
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
      throw new Error(`Защищённые поля изменились во время usage backfill: ${key}`);
    }
  }
}

const enrichedInDeck = db.prepare(`
  SELECT COUNT(*) AS count
  FROM notes n
  JOIN decks d ON d.id = n.deck_id
  WHERE n.note_type = 'english_context'
    AND d.name = ?
    AND n.extra LIKE '%data-dictionary-version="2"%'
`).get(deckPath).count;

console.log(JSON.stringify({
  event: "complete",
  dryRun,
  deckPath,
  selected: notes.length,
  updated,
  failed,
  totalPatterns,
  enrichedInDeck,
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
      SELECT id, deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
             sentence, audio, audio_meta, image, source, synonyms, created_at,
             note_type, fields_json
      FROM notes ORDER BY id
    `),
  };
}

function fingerprint(sql) {
  return createHash("sha256")
    .update(JSON.stringify(db.prepare(sql).all()))
    .digest("hex");
}

function countOccurrences(value, needle) {
  return String(value || "").split(needle).length - 1;
}

function numericArgument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} требует положительный ID.`);
  return value;
}

function textArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = String(process.argv[index + 1] || "").trim();
  if (!value || value.startsWith("--")) throw new RangeError(`${name} требует название колоды.`);
  return value;
}

function boundedNumericArgument(name, fallback, minimum, maximum) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} должен быть целым числом от ${minimum} до ${maximum}.`);
  }
  return value;
}

function plainText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
