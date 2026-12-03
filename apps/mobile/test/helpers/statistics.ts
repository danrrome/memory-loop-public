import type { Statistics, Period } from "../../src/statistics/types";
export async function statisticsFixture(
  period: Period = "7",
): Promise<Statistics> {
  const url = new URL("../../../../src/statistics.mjs", import.meta.url).href;
  const {
    statisticsActivity,
    statisticsCollection,
    statisticsForecast,
    statisticsRecall,
  } = await import(url);
  const data = { notes: [], cards: [], events: [] },
    options = {
      period,
      now: new Date("2026-10-15T10:00:00Z"),
      timeZone: "Asia/Tokyo",
    },
    { periodEvents, ...activity } = statisticsActivity(data, options);
  return {
    scope: { deckId: null, name: "Whole collection", includesDeleted: true },
    ...activity,
    ...statisticsCollection(data, activity.range),
    forecast: statisticsForecast(data, options),
    ...statisticsRecall(periodEvents, activity.range),
  };
}
