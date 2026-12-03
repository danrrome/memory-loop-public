import { configuredStudyTimeZone } from "./day-boundary.mjs";

export const STATISTICS_PERIODS = new Set(["7", "30", "90", "365", "all"]);
const formatters = new Map();

// Group UTC timestamps by the same local date used by the study limits.
export function statisticsDateKey(value, timeZone = configuredStudyTimeZone()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RangeError("Некорректная дата статистики.");
  if (!formatters.has(timeZone)) formatters.set(timeZone, new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }));
  const parts = Object.fromEntries(formatters.get(timeZone).formatToParts(date).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function shiftStatisticsDate(key, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isInteger(days)) {
    throw new RangeError("Некорректный календарный день.");
  }
  const date = new Date(`${key}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== key) {
    throw new RangeError("Некорректный календарный день.");
  }
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function statisticsRange({ period = "30", now = new Date(), firstDate = null,
  timeZone = configuredStudyTimeZone() } = {}) {
  period = String(period);
  if (!STATISTICS_PERIODS.has(period)) throw new RangeError("Период: 7, 30, 90, 365 или all.");
  const today = statisticsDateKey(now, timeZone);
  const start = period === "all" ? (firstDate && firstDate < today ? firstDate : today)
    : shiftStatisticsDate(today, 1 - Number(period));
  const dates = [];
  for (let date = start; date <= today; date = shiftStatisticsDate(date, 1)) {
    dates.push(date);
    if (dates.length > 36600) throw new RangeError("История статистики слишком длинная.");
  }
  return { period, start, end: today, today, dates, timeZone };
}
