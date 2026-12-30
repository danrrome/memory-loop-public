import { activeCard } from "./active-cards";
import type { SqlDriver } from "../cache/store";
import { plain } from "./presentation";

// One key per note, regardless of which of its four study cards was open.
// Its value is the exact asset seen by the reader, never a second media copy.
const prefix = "replace-image:";
export const replacementKey = (noteId: string) => prefix + noteId;
export type ImageMark = { noteId: string; assetId: string; marked: boolean };
export type ReplacementItem = Omit<ImageMark, "marked"> & {
  word: string; sentence: string; path: string;
};

// The generator replaces the main English illustration only. Imported image
// tags can contain legacy paths, so use the actual note-to-media relation.
// Refuse ambiguous multi-image fields rather than replacing several at once.
const eligible = `
  n.note_type='english_context' AND instr('::'||lower(d.path)||'::','::movies::')=0
  AND (SELECT count(*) FROM json_each(n.media) j
       WHERE json_extract(j.value,'$.kind')='image'
       AND json_extract(j.value,'$.field')='image')=1
  AND EXISTS (SELECT 1 FROM json_each(n.media) j
       WHERE json_extract(j.value,'$.kind')='image'
       AND json_extract(j.value,'$.field')='image'
       AND json_extract(j.value,'$.id')=m.id)`;

// Resolve just the card that was enlarged. A stale presentation, unrelated
// asset, movie frame or deleted note must never create a replacement request.
export async function imageMarkForCard(db: SqlDriver, cardId: string, assetId: string) {
  const row = await db.getFirstAsync<{ id: number; marked: number }>(`
    SELECT n.id, r.value=m.id AS marked
    FROM cards c JOIN notes n ON n.id=c.note_id JOIN decks d ON d.id=n.deck_id
    JOIN media m ON m.id=? AND m.mime LIKE 'image/%'
    LEFT JOIN metadata r ON r.key=?||n.id
    WHERE c.id=? AND ${activeCard} AND ${eligible}`, assetId, prefix, cardId);
  return row ? { noteId: String(row.id), assetId, marked: !!row.marked } : null;
}

// Called inside the collection's serialized transaction. Setting an explicit
// state is safe to retry even if the first confirmation was lost.
export async function writeImageMark(db: SqlDriver, noteId: string, assetId: string, marked: boolean) {
  const key = replacementKey(noteId);
  if (!marked) {
    // An old screen must not clear a later mark on a different picture.
    await db.runAsync("DELETE FROM metadata WHERE key=? AND value=?", key, assetId);
    return;
  }
  const current = await db.getFirstAsync(`
    SELECT n.id FROM notes n JOIN decks d ON d.id=n.deck_id
    JOIN media m ON m.id=? AND m.mime LIKE 'image/%'
    WHERE n.id=? AND ${eligible}`, assetId, noteId);
  if (!current) throw Error("PERSONAL_IMAGE_CHANGED");
  await db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", key, assetId);
}

// Start at the indexed metadata prefix, read only marked notes and never
// decode their pictures here. Another device may already have replaced one.
export async function listImageReplacements(db: SqlDriver): Promise<ReplacementItem[]> {
  const rows = await db.getAllAsync<ReplacementItem>(`
    SELECT CAST(n.id AS TEXT) AS noteId, m.id AS assetId, n.word, d.path,
           coalesce(json_extract(n.fields,'$.sentence'),json_extract(n.fields,'$.Sentence'),'') AS sentence
    FROM metadata r JOIN notes n ON n.id=CAST(substr(r.key,?) AS INTEGER)
    JOIN decks d ON d.id=n.deck_id JOIN media m ON m.id=r.value AND m.mime LIKE 'image/%'
    WHERE r.key GLOB 'replace-image:*' AND r.key=?||n.id AND ${eligible}
    ORDER BY n.word COLLATE NOCASE,n.id`, prefix.length + 1, prefix);
  return rows.map(row => ({ ...row, sentence: plain(row.sentence) }));
}
