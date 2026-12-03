import { createHash } from "node:crypto";
import { acquirePronunciationWithAiFallback } from "../src/ai-speech.mjs";
import { db, MEDIA_DIR, updateNoteAudio } from "../src/database.mjs";
import { audioMetadataJson } from "../src/pronunciation-audio.mjs";

const dryRun = process.argv.includes("--dry-run");
const notes = db.prepare(`
  SELECT id, word, transcription, audio, audio_meta, note_type, fields_json
  FROM notes
  WHERE TRIM(audio) = ''
     OR json_extract(audio_meta, '$.status') IN ('missing', 'error')
  ORDER BY id
`).all();
const before = protectedState();
const results = [];

for (const note of notes) {
  const language = note.note_type === "japanese_kiku" ? "ja" : "en";
  const text = language === "ja"
    ? japaneseExpression(note)
    : plainText(note.word);
  if (dryRun) {
    results.push({ id: note.id, word: text, language, status: "would-generate" });
    continue;
  }
  const pronunciation = await acquirePronunciationWithAiFallback({
    word: text,
    language,
    mediaDirectory: MEDIA_DIR,
  });
  if (!pronunciation.audio || pronunciation.metadata?.status !== "found") {
    throw new Error(`${text}: не удалось получить ни живую, ни AI-озвучку.`);
  }
  updateNoteAudio(note.id, {
    audio: pronunciation.audio,
    audioMeta: audioMetadataJson(pronunciation),
  });
  results.push({
    id: note.id,
    word: text,
    language,
    provider: pronunciation.metadata.provider,
    synthetic: Boolean(pronunciation.metadata.synthetic),
  });
}

const after = protectedState();
if (!dryRun) {
  for (const key of ["cards", "reviews", "cardFingerprint", "protectedNoteFingerprint"]) {
    if (before[key] !== after[key]) throw new Error(`AI audio backfill изменил защищённое состояние: ${key}`);
  }
}

console.log(JSON.stringify({
  event: "complete",
  dryRun,
  selected: notes.length,
  results,
  protectedStateUnchanged: true,
}, null, 2));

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
             sentence, image, source, extra, synonyms, created_at, note_type, fields_json
      FROM notes ORDER BY id
    `),
  };
}

function fingerprint(sql) {
  return createHash("sha256").update(JSON.stringify(db.prepare(sql).all())).digest("hex");
}

function japaneseExpression(note) {
  try {
    return String(JSON.parse(note.fields_json || "{}").Expression || note.word).trim();
  } catch {
    return plainText(note.word);
  }
}

function plainText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}
