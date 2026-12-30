import { activeCard } from "./active-cards";
import { ProductApiFailure } from "../api/authenticated-client";
import type { SqlDriver, SqlValue } from "../cache/store";
import type { ReviewReceipt } from "../study/review-action";

// One pointer per collection, written in the same transaction as the grade.
// A deleted event must never expose the previous event as a second undo.
const slot = "personal-last-review-v1";
type Scope = { clause: string; values: SqlValue[] };
type UndoPoint = {
  id: string; card: number; note: number; deck: number; version: number;
  day: string; due: string; state: number; memory: string;
};

export async function rememberGrade(db: SqlDriver, point: UndoPoint) {
  await db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", slot, JSON.stringify(point));
}

// Only a local answer with a known before-image is eligible. Imported history,
// other decks, yesterday's grades and deleted cards are never undo targets.
export async function lastReviewId(db: SqlDriver, scope: Scope, day: string): Promise<string | undefined> {
  const row = await db.getFirstAsync<{ id: string }>(`
    SELECT e.id FROM metadata m JOIN events e ON e.id=json_extract(m.value,'$.id')
    JOIN cards c ON c.id=e.card_id AND c.note_id=e.note_id
    JOIN notes n ON n.id=c.note_id AND n.deck_id=e.deck_id
    WHERE m.key=? AND e.day=? AND c.version=json_extract(m.value,'$.version')
      AND ${activeCard} AND ${scope.clause}`, slot, day, ...scope.values);
  return row?.id;
}

// Only pre-render a point that passed the same owner, deck, version and
// date checks as the undo arrow. This function performs no writes.
export async function readUndoPoint(db: SqlDriver, reviewId: string) {
  const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM metadata WHERE key=?", slot);
  const point: UndoPoint | null = row && JSON.parse(row.value);
  return point?.id === reviewId ? point : null;
}

// The caller holds the journal transaction. If any validation, write, card
// rendering or publication fails, all the changes below roll back together.
export async function restoreGrade(db: SqlDriver, scope: Scope, day: string, reviewId: string) {
  const saved = await db.getFirstAsync<{ value: string }>("SELECT value FROM metadata WHERE key=?", slot);
  const point: UndoPoint | null = saved && JSON.parse(saved.value);
  if (!point || point.id !== reviewId || point.day !== day) throw new ProductApiFailure("CONFLICT");
  const row = await db.getFirstAsync<{
    version: number; state: number; due: string; memory: string; receipt: string;
    detail: string | null; state_before: number | null;
  }>(`
    SELECT c.version,c.state,c.due,c.memory,r.value AS receipt,e.detail,e.state_before
    FROM cards c JOIN notes n ON n.id=c.note_id JOIN receipts r ON r.key=?
    LEFT JOIN events e ON e.id=r.key AND e.card_id=c.id AND e.note_id=n.id AND e.deck_id=n.deck_id AND e.day=?
    WHERE c.id=? AND c.note_id=? AND n.deck_id=? AND ${activeCard} AND ${scope.clause}`,
    reviewId, day, point.card, point.note, point.deck, ...scope.values);
  if (!row) throw new ProductApiFailure("CONFLICT");
  const receipt = JSON.parse(row.receipt) as { data?: ReviewReceipt; undone?: boolean };
  if (receipt.undone) {
    // A lost acknowledgement may lead to a retry. Return the restored card
    // without changing its version twice or touching another answer.
    if (row.detail !== null || row.version !== point.version + 1 || row.memory !== point.memory ||
        row.due !== point.due || row.state !== point.state) throw new ProductApiFailure("CONFLICT");
    return point.card;
  }
  const event = row.detail && JSON.parse(row.detail);
  if (!event || row.version !== point.version || receipt.data?.review_id !== reviewId ||
      receipt.data.card_id !== String(point.card) || receipt.data.card_version !== point.version ||
      row.state_before !== point.state || row.state !== event.after?.state || row.due !== event.after?.due ||
      JSON.stringify(event.after) !== row.memory || JSON.stringify(event.before) !== JSON.stringify(JSON.parse(point.memory)))
    throw new ProductApiFailure("STALE_VERSION");

  // Restore exact scheduling fields, including the original due timestamp.
  // Advance the revision so stale questions can never grade this card again.
  await db.runAsync("UPDATE cards SET state=?,due=?,memory=?,version=version+1 WHERE id=?",
    point.state, point.due, point.memory, point.card);
  await db.runAsync("DELETE FROM events WHERE id=?", reviewId);
  // Reserve the old operation key. A delayed retry must not reapply the grade.
  await db.runAsync("UPDATE receipts SET value=? WHERE key=?", JSON.stringify({ undone: true }), reviewId);
  return point.card;
}
