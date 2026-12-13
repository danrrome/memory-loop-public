export const periods = ["7", "30", "90", "365", "all"] as const;
export type Period = (typeof periods)[number];
export type StatisticsFilter = {
  period: Period;
  deck_id: string;
  include_children: boolean;
};
export type DailyActivity = {
  date: string;
  answers: number;
  learning: number;
  review: number;
  relearning: number;
  introduced: number;
};
export type Counts = {
  answers: number;
  cards: number;
  notes: number;
  again: number;
};
export type RecallCount = {
  passed: number;
  failed: number;
  total: number;
  percent: number | null;
};
export type CompositionKey =
  "new" | "learning" | "young" | "mature" | "relearning";
export type Statistics = {
  addedUnknown?: number;
  scope: { deckId: string | null; name: string; includesDeleted: boolean };
  range: {
    period: Period;
    start: string;
    end: string;
    today: string;
    dates: string[];
    timeZone: string;
  };
  daily: DailyActivity[];
  today: Counts & { introduced: number };
  summary: Counts & { activeDays: number; introduced: number };
  collection: {
    cards: number;
    notes: number;
    startedNotes: number;
    composition: Array<{ key: CompositionKey; label: string; count: number }>;
  };
  added: Array<{ date: string; notes: number }>;
  forecast: {
    days: Array<{ date: string; cards: number }>;
    overdue: number;
    dueNow: number;
    beyond: number;
    today: number;
    scheduled: number;
  };
  recall: RecallCount & {
    young: RecallCount;
    mature: RecallCount;
    unknown: RecallCount;
    daily: Array<RecallCount & { date: string }>;
  };
  ratings: Array<{
    rating: 1 | 2 | 3 | 4;
    label: string;
    count: number;
    percent: number;
  }>;
};
export const count = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) >= 0;
export const dayKey = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const counts = (v: unknown, keys: string[]) =>
  object(v) && keys.every((k) => count(v[k]));
const percent = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;
function recall(v: unknown): v is RecallCount {
  return (
    object(v) &&
    counts(v, ["passed", "failed", "total"]) &&
    Number(v.passed) + Number(v.failed) === v.total &&
    (v.total === 0 ? v.percent === null : percent(v.percent))
  );
}
export function isStatistics(value: unknown): value is Statistics {
  if (
    !object(value) ||
    ![
      "scope",
      "range",
      "daily",
      "today",
      "summary",
      "collection",
      "added",
      "forecast",
      "recall",
      "ratings",
    ].every((k) => Object.hasOwn(value, k))
  )
    return false;
  if (value.addedUnknown !== undefined && !count(value.addedUnknown)) return false;
  const s = value as unknown as Statistics,
    r = s.range;
  if (
    !object(s.scope) ||
    !(
      s.scope.deckId === null ||
      (typeof s.scope.deckId === "string" && /^[1-9]\d*$/.test(s.scope.deckId))
    ) ||
    typeof s.scope.name !== "string" ||
    typeof s.scope.includesDeleted !== "boolean" ||
    !object(r) ||
    !periods.includes(r.period) ||
    !dayKey(r.start) ||
    !dayKey(r.end) ||
    r.today !== r.end ||
    r.start > r.end ||
    typeof r.timeZone !== "string" ||
    !Array.isArray(r.dates) ||
    !r.dates.length ||
    r.dates.length > 36600 ||
    r.dates[0] !== r.start ||
    r.dates.at(-1) !== r.end ||
    !r.dates.every(
      (d, i) =>
        dayKey(d) &&
        (!i || Date.parse(d) - Date.parse(r.dates[i - 1]) === 86400000),
    )
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: r.timeZone });
  } catch {
    return false;
  }
  if (
    !counts(s.today, ["answers", "cards", "notes", "again", "introduced"]) ||
    !counts(s.summary, [
      "answers",
      "cards",
      "notes",
      "again",
      "introduced",
      "activeDays",
    ]) ||
    !Array.isArray(s.daily) ||
    s.daily.length !== r.dates.length ||
    !s.daily.every(
      (d, i) =>
        d &&
        d.date === r.dates[i] &&
        counts(d, [
          "answers",
          "learning",
          "review",
          "relearning",
          "introduced",
        ]),
    )
  )
    return false;
  const c = s.collection,
    keys = ["new", "learning", "young", "mature", "relearning"];
  if (
    !counts(c, ["cards", "notes", "startedNotes"]) ||
    !Array.isArray(c.composition) ||
    c.composition.length !== 5 ||
    !c.composition.every(
      (v, i) =>
        v && v.key === keys[i] && typeof v.label === "string" && count(v.count),
    ) ||
    c.composition.reduce((n, v) => n + v.count, 0) !== c.cards
  )
    return false;
  if (
    !Array.isArray(s.added) ||
    s.added.length !== r.dates.length ||
    !s.added.every((v, i) => v && v.date === r.dates[i] && count(v.notes))
  )
    return false;
  const f = s.forecast;
  if (
    !counts(f, ["overdue", "dueNow", "beyond", "today", "scheduled"]) ||
    !Array.isArray(f.days) ||
    f.days.length !== 30 ||
    !f.days.every(
      (v, i) =>
        v &&
        dayKey(v.date) &&
        count(v.cards) &&
        Date.parse(v.date) - Date.parse(r.today) === i * 86400000,
    )
  )
    return false;
  if (
    !recall(s.recall) ||
    !["young", "mature", "unknown"].every((k) =>
      recall(s.recall[k as "young"]),
    ) ||
    !Array.isArray(s.recall.daily) ||
    s.recall.daily.length !== r.dates.length ||
    !s.recall.daily.every((v, i) => recall(v) && v.date === r.dates[i])
  )
    return false;
  return (
    Array.isArray(s.ratings) &&
    s.ratings.length >= 3 &&
    s.ratings.length <= 4 &&
    new Set(s.ratings.map((v) => v?.rating)).size === s.ratings.length &&
    s.ratings.every(
      (v) =>
        v &&
        [1, 2, 3, 4].includes(v.rating) &&
        typeof v.label === "string" &&
        count(v.count) &&
        percent(v.percent),
    )
  );
}
export function statisticsPath(filter: StatisticsFilter) {
  if (
    !periods.includes(filter.period) ||
    (filter.deck_id && !/^[1-9]\d*$/.test(filter.deck_id))
  )
    throw Error("Invalid statistics filter");
  const query = new URLSearchParams({
    period: filter.period,
    include_children: String(filter.include_children),
  });
  if (filter.deck_id) query.set("deck_id", filter.deck_id);
  return "/statistics?" + query;
}
