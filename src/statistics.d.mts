/** Portable statistics inputs. No database driver or network belongs here. */
export type StatisticsNote = { id: number; deck_id: number; created_at?: string | null };
export type StatisticsCard = { id: number; note_id: number; state: number; scheduled_days: number; due: string; reps: number };
export type StatisticsEvent = { card_id: number; note_id: number; occurred_at: string; state_before: number; rating: number; scheduled_days_before?: number | null };
export type StatisticsData = { notes: StatisticsNote[]; cards: StatisticsCard[]; events: StatisticsEvent[] };
export type StatisticsRange = { period: string; start: string; end: string; today: string; dates: string[]; timeZone: string };
export type StatisticsOptions = { period?: string; now?: Date; timeZone?: string };
export function statisticsActivity(data: StatisticsData, options?: StatisticsOptions): { range: StatisticsRange; daily: unknown[]; today: unknown; summary: unknown; periodEvents: Array<StatisticsEvent & { date: string }> };
export function statisticsCollection(data: StatisticsData, range: StatisticsRange): Record<string, unknown>;
export function statisticsForecast(data: StatisticsData, options?: StatisticsOptions): unknown;
export function statisticsRecall(events: Array<StatisticsEvent & { date: string }>, range: StatisticsRange): Record<string, unknown>;
