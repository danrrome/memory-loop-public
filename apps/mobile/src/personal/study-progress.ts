import { activeCard, activeEvent } from "./active-cards";
import type { SqlDriver, SqlValue } from "../cache/store";
import type { StudyCard } from "../study/types";
import { dateKey, nextDay } from "./scheduler";

// Both ordinary selection and look-ahead use the same priority. In the
// personal database 2 is review, 1 and 3 are learning and relearning.
export const studyPriority = "CASE WHEN c.state=2 THEN 0 WHEN c.state IN(1,3) THEN 1 ELSE 2 END";
export function studyGroup(state: StudyCard["state"]) {
  return state === "review" ? "due" : state === "new" ? "new" : "learn";
}

export type DailyCount = { done: number; total: number };
export type StudyProgress = {
  day: string;
  until: number;
  due: DailyCount;
  learn: DailyCount;
  new: DailyCount;
};

// Read the existing review history, never a session counter. A failed or
// repeated save cannot invent another event. Group each answer by the state
// BEFORE its grade, even when that grade moves it into another category.
export async function readStudyProgress(db: SqlDriver, scope: { clause: string; values: SqlValue[] },
  at: Date, zone: string): Promise<StudyProgress> {
  const day = dateKey(at, zone), end = nextDay(at, 1, zone);
  const rows = await db.getAllAsync<{
    reviews: number; learning: number; introduced: number;
    due_left: number; learn_left: number; new_left: number;
  }>(`
    WITH answered AS (
      SELECT n.deck_id, sum(e.state_before=2) AS reviews,
             sum(e.state_before IN (1,3)) AS learning,
             count(DISTINCT CASE WHEN e.state_before=0 THEN e.card_id END) AS introduced
      FROM events e JOIN notes n ON n.id=e.note_id
      WHERE ${activeEvent} AND e.day=? AND ${scope.clause} GROUP BY n.deck_id
    ), eligible AS (
      -- Only one sibling can be studied per note today. Prefer a ready
      -- question over a later one, then follow the normal stage ordering.
      SELECT n.deck_id, c.note_id,
             min((CASE WHEN c.due<=? THEN 0 ELSE 3 END) + ${studyPriority}) % 3 AS stage
      FROM cards c JOIN notes n ON n.id=c.note_id JOIN decks d ON d.id=n.deck_id
      LEFT JOIN answered a ON a.deck_id=n.deck_id
      WHERE ${activeCard} AND c.due<? AND ${scope.clause}
        AND (c.state<>0 OR coalesce(a.introduced,0)<d.daily_new_limit)
        AND NOT EXISTS (SELECT 1 FROM events e WHERE ${activeEvent} AND e.day=? AND e.note_id=c.note_id AND e.card_id<>c.id)
      GROUP BY n.deck_id,c.note_id
    ), remaining AS (
      SELECT deck_id, sum(stage=0) AS due_left, sum(stage=1) AS learn_left,
             sum(stage=2) AS new_left FROM eligible GROUP BY deck_id
    )
    SELECT coalesce(a.reviews,0) AS reviews, coalesce(a.learning,0) AS learning,
           coalesce(a.introduced,0) AS introduced, coalesce(r.due_left,0) AS due_left,
           coalesce(r.learn_left,0) AS learn_left,
           min(coalesce(r.new_left,0), max(0,d.daily_new_limit-coalesce(a.introduced,0))) AS new_left
    FROM decks d LEFT JOIN answered a ON a.deck_id=d.id LEFT JOIN remaining r ON r.deck_id=d.id
    WHERE a.deck_id IS NOT NULL OR r.deck_id IS NOT NULL`,
    day, ...scope.values, at.toISOString(), end.toISOString(), ...scope.values, day);
  // Cap new cards in each child deck before adding up the selected branch.
  const result: StudyProgress = { day, until: end.getTime(),
    due: { done: 0, total: 0 }, learn: { done: 0, total: 0 }, new: { done: 0, total: 0 } };
  for (const row of rows) {
    result.due.done += row.reviews;
    result.due.total += row.reviews + row.due_left;
    result.learn.done += row.learning;
    result.learn.total += row.learning + row.learn_left;
    result.new.done += row.introduced;
    result.new.total += row.introduced + row.new_left;
  }
  return result;
}
