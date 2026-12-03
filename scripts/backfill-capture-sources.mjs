import { chooseCaptureSourceTitle } from "../src/capture-source.mjs";
import { enrichVocabularyNote } from "../src/ai.mjs";
import { db, updateNote } from "../src/database.mjs";

const dryRun = process.argv.includes("--dry-run");
const notes = db.prepare(`
  SELECT id, word, sentence, source
  FROM notes
  WHERE source LIKE '%http://%'
     OR source LIKE '%https://%'
     OR (source LIKE '%Смотреть%' AND source LIKE '%онлайн%')
  ORDER BY id
`).all();

let updated = 0;
const skipped = [];
for (const note of notes) {
  const pageTitle = String(note.source).split(/\s+[—–]\s+https?:\/\//u)[0];
  const enrichment = await enrichVocabularyNote({
    word: note.word,
    sentence: note.sentence,
    source: note.source,
  });
  const title = chooseCaptureSourceTitle({
    aiTitle: enrichment.source_title,
    pageTitle,
  });
  if (!title) {
    skipped.push({ id: note.id, source: note.source });
    continue;
  }
  if (!dryRun) updateNote(note.id, { source: escapeHtml(title) });
  updated += 1;
  console.log(JSON.stringify({ id: note.id, before: note.source, after: title }));
}

console.log(JSON.stringify({ dryRun, selected: notes.length, updated, skipped }, null, 2));
if (skipped.length) process.exitCode = 2;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
