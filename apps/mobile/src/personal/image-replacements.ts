import { activeCard } from "./active-cards";
import type { SqlDriver } from "../cache/store";
import { plain } from "./presentation";

// Keep legacy primary marks and use a distinct suffix for each extra meaning.
// Its value is the exact asset seen by the reader, never a second media copy.
const prefix = "replace-image:";
export const replacementKey = (noteId: string,index?:number) => prefix + noteId + (index===undefined ? "" : ":"+index);
export type ImageMark = { noteId: string; assetId: string; marked: boolean };
export type ReplacementItem = Omit<ImageMark, "marked"> & {
  senseIndex?:number; word: string; sentence: string; path: string;
};

// Join the exact attachment. The ordinal must still exist on this note.
const field="json_extract(j.value,'$.field')";
const slot="CAST(substr("+field+",13) AS INTEGER)";
const matching=` JOIN json_each(n.media) j ON json_extract(j.value,'$.id')=m.id
  AND json_extract(j.value,'$.kind')='image' `;
const suffix=`CASE WHEN ${field}='image' THEN '' ELSE ':'||${slot} END`;
const eligible = `
  n.note_type='english_context' AND instr('::'||lower(d.path)||'::','::movies::')=0
  AND (${field}='image' OR (${field}='sense-image:'||${slot} AND ${slot}>=0 AND EXISTS
    (SELECT 1 FROM cards extra WHERE extra.note_id=n.id AND extra.ord=1000+${slot})))
  AND (SELECT count(*) FROM json_each(n.media) other
       WHERE json_extract(other.value,'$.kind')='image'
       AND json_extract(other.value,'$.field')=${field})=1`;

// Resolve just the card that was enlarged. A stale presentation, unrelated
// asset, movie frame or deleted note must never create a replacement request.
export async function imageMarkForCard(db: SqlDriver, cardId: string, assetId: string) {
  const row = await db.getFirstAsync<{ id: number; marked: number }>(`
    SELECT n.id, r.value=m.id AS marked
    FROM cards c JOIN notes n ON n.id=c.note_id JOIN decks d ON d.id=n.deck_id
    JOIN media m ON m.id=? AND m.mime LIKE 'image/%'
    ${matching} LEFT JOIN metadata r ON r.key=?||n.id||${suffix}
    WHERE c.id=? AND ${activeCard} AND ${eligible}
    AND (c.ord=1 OR c.ord=CASE WHEN ${field}='image' THEN 3 ELSE 1000+${slot} END)`, assetId, prefix, cardId);
  return row ? { noteId: String(row.id), assetId, marked: !!row.marked } : null;
}

// Called inside the collection's serialized transaction. Setting an explicit
// state is safe to retry even if the first confirmation was lost.
export async function writeImageMark(db: SqlDriver, noteId: string, assetId: string, marked: boolean) {
  if (!marked) {
    // An old screen must not clear a later mark on a different picture.
    await db.runAsync("DELETE FROM metadata WHERE (key=? OR key GLOB ?) AND value=?", replacementKey(noteId), replacementKey(noteId)+":*", assetId);
    return;
  }
  const current = await db.getFirstAsync<{suffix:string}>(`
    SELECT ${suffix} AS suffix FROM notes n JOIN decks d ON d.id=n.deck_id
    JOIN media m ON m.id=? AND m.mime LIKE 'image/%'
    ${matching} WHERE n.id=? AND ${eligible}`, assetId, noteId);
  if (!current) throw Error("PERSONAL_IMAGE_CHANGED");
  await db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", replacementKey(noteId)+current.suffix, assetId);
}

// Start at the indexed metadata prefix, read only marked notes and never
// decode their pictures here. Another device may already have replaced one.
export async function listImageReplacements(db: SqlDriver): Promise<ReplacementItem[]> {
  const rows = await db.getAllAsync<ReplacementItem & {slot:number|null}>(`
    SELECT CAST(n.id AS TEXT) AS noteId, m.id AS assetId, n.word, d.path,
           CASE WHEN ${field}!='image' THEN ${slot} END AS slot,
           CASE WHEN ${field}='image' THEN coalesce(json_extract(n.fields,'$.sentence'),json_extract(n.fields,'$.Sentence'),'')
           ELSE json_extract(s.value,'$['||${slot}||'].example') END AS sentence
    FROM metadata r JOIN notes n ON n.id=CAST(substr(r.key,?) AS INTEGER)
    JOIN decks d ON d.id=n.deck_id JOIN media m ON m.id=r.value AND m.mime LIKE 'image/%'
    ${matching} LEFT JOIN metadata s ON s.key='personal-senses:'||n.id
    WHERE r.key GLOB 'replace-image:*' AND r.key=?||n.id||${suffix} AND ${eligible}
    ORDER BY n.word COLLATE NOCASE,n.id`, prefix.length + 1, prefix);
  return rows.map(({slot,...row}) => ({ ...row, ...(slot===null?{}:{senseIndex:slot}), sentence: plain(row.sentence || "") }));
}
