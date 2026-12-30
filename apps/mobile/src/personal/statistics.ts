import { activeCard } from "./active-cards";
import type { SqlDriver, SqlValue } from "../cache/store";
import { ProductApiFailure } from "../api/authenticated-client";
import { isStatistics, periods } from "../statistics/types";
import { statisticsActivity, statisticsCollection, statisticsForecast, statisticsRecall,
  type StatisticsNote, type StatisticsCard, type StatisticsEvent } from "../../../../src/statistics.mjs";

/** The caller holds the same consistent transaction used by other local reads.
 * Read identifiers and scheduling facts, never note text, media or credentials.
 * All-time events are needed for first-answer dates and ever-started notes,
 * even when the visible period is short. Shared maths keeps Service parity. */
export async function localStatistics(db: SqlDriver, query: URLSearchParams,
  scope: { clause: string; values: SqlValue[] }, name: string, at: Date, timeZone: string) {
  const period = query.get("period") || "30";
  if (!periods.includes(period as typeof periods[number])) throw new ProductApiFailure("INVALID_REQUEST");
  const notes = await db.getAllAsync<StatisticsNote>(`SELECT n.id,n.deck_id,m.value AS created_at
    FROM notes n LEFT JOIN metadata m ON m.key='note-created:'||n.id WHERE n.note_type='english_context' AND ${scope.clause}`, ...scope.values);
  const cards = await db.getAllAsync<StatisticsCard>(`SELECT c.id,c.note_id,c.state,c.due,
    COALESCE(json_extract(c.memory,'$.scheduled_days'),0) AS scheduled_days,
    COALESCE(json_extract(c.memory,'$.reps'),0) AS reps
    FROM cards c JOIN notes n ON n.id=c.note_id WHERE ${activeCard} AND ${scope.clause}`, ...scope.values);
  // Whole-collection history retains deleted notes; a deck follows current
  // membership, including imported :: subdecks without a parent_id column.
  const events = await db.getAllAsync<StatisticsEvent>(`SELECT e.card_id,e.note_id,e.at AS occurred_at,e.rating,e.state_before,
    COALESCE(json_extract(e.detail,'$.before.scheduled_days'),json_extract(e.detail,'$.scheduled_days_before')) AS scheduled_days_before
    FROM events e LEFT JOIN notes n ON n.id=e.note_id LEFT JOIN cards c ON c.id=e.card_id
    WHERE (c.id IS NULL OR (${activeCard})) AND ${scope.clause} ORDER BY e.at,e.id`, ...scope.values);
  const data = { notes, cards, events }, options = { period, now: at, timeZone };
  const { periodEvents, ...activity } = statisticsActivity(data, options);
  const result = { scope: { deckId: query.get("deck_id") || null, name, includesDeleted: !query.get("deck_id") },
    ...activity, ...statisticsCollection(data, activity.range), forecast: statisticsForecast(data, options),
    ...statisticsRecall(periodEvents, activity.range), addedUnknown: notes.filter(n => !n.created_at).length };
  // Validate the exact existing screen contract, rather than opening a tab
  // whose graphs would silently accept incomplete or inconsistent values.
  if (!isStatistics(result)) throw new ProductApiFailure("INVALID_RESPONSE");
  return result;
}
