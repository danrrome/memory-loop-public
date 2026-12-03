import { db } from "../src/database.mjs";

// General American IPA. Multi-word expressions keep their natural weak forms.
const TRANSCRIPTIONS = new Map([
  ["quell", "/kwɛl/"],
  ["noticeably", "/ˈnoʊtɪsəbli/"],
  ["aroused", "/əˈraʊzd/"],
  ["to go on record", "/tə ɡoʊ ɑn ˈrɛkərd/"],
  ["shame", "/ʃeɪm/"],
  ["charge", "/tʃɑrdʒ/"],
  ["why on earth", "/waɪ ɑn ɝθ/"],
  ["controversial", "/ˌkɑntrəˈvɝʃəl/"],
  ["engorged", "/ɪnˈɡɔrdʒd/"],
  ["out of sorts", "/aʊt əv sɔrts/"],
  ["skirting", "/ˈskɝtɪŋ/"],
  ["outermost", "/ˈaʊtərˌmoʊst/"],
  ["tidal", "/ˈtaɪdəl/"],
  ["certain", "/ˈsɝtən/"],
  ["significant", "/sɪɡˈnɪfɪkənt/"],
  ["nuts", "/nʌts/"],
  ["tenured", "/ˈtɛnjərd/"],
  ["bottom line", "/ˈbɑtəm laɪn/"],
  ["outfitted with", "/ˈaʊtˌfɪtɪd wɪð/"],
  ["to deflect", "/tə dɪˈflɛkt/"],
  ["gridlocked", "/ˈɡrɪdˌlɑkt/"],
  ["atrocious", "/əˈtroʊʃəs/"],
  ["sit tight and assess", "/sɪt taɪt ən əˈsɛs/"],
  ["drought", "/draʊt/"],
  ["salute", "/səˈlut/"],
  ["adversary", "/ˈædvərˌsɛri/"],
  ["strike down", "/straɪk daʊn/"],
]);

const notes = db.prepare("SELECT id, word FROM notes ORDER BY id").all();
const update = db.prepare("UPDATE notes SET transcription = ? WHERE id = ?");
let updated = 0;
const missing = [];

db.exec("BEGIN IMMEDIATE");
try {
  for (const note of notes) {
    const plainWord = note.word
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    const transcription = TRANSCRIPTIONS.get(plainWord);
    if (!transcription) {
      missing.push(note.word);
      continue;
    }
    update.run(transcription, note.id);
    updated += 1;
  }
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}

if (missing.length) {
  throw new Error(`Нет транскрипции для: ${missing.join(", ")}`);
}

console.log(JSON.stringify({ updated, missing: missing.length }, null, 2));
