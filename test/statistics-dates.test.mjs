import test from "node:test";
import assert from "node:assert/strict";
import { statisticsDateKey, shiftStatisticsDate, statisticsRange } from "../src/statistics-dates.mjs";

test("statistics uses local midnight through both DST changes", () => {
  assert.equal(statisticsDateKey("2026-09-30T23:01:00Z", "Europe/London"), "2026-10-01");
  assert.equal(statisticsDateKey("2026-03-29T23:01:00Z", "Europe/London"), "2026-03-30");
  assert.equal(statisticsDateKey("2026-10-25T23:01:00Z", "Europe/London"), "2026-10-25");
  assert.equal(statisticsDateKey("2026-10-25T01:30:00Z", "Europe/London"), "2026-10-25");
});

test("period includes today and fills every calendar date", () => {
  const range = statisticsRange({ period: 7, now: "2026-03-31T12:00:00Z" });
  assert.equal(range.start, "2026-03-25");
  assert.equal(range.dates.length, 7);
  assert.equal(range.end, "2026-03-31");
  assert.equal(shiftStatisticsDate("2028-02-28", 1), "2028-02-29");
  assert.equal(shiftStatisticsDate("2026-12-31", 1), "2027-01-01");
});

test("all history and invalid inputs have explicit behavior", () => {
  assert.equal(statisticsRange({ period: "all", now: "2026-10-02", firstDate: "2026-09-30" }).dates.length, 3);
  assert.equal(statisticsRange({ period: "all", now: "2026-10-02" }).dates.length, 1);
  assert.throws(() => statisticsRange({ period: "-1" }), RangeError);
  assert.throws(() => shiftStatisticsDate("2026-02-30", 1), RangeError);
  assert.throws(() => statisticsDateKey("bad"), RangeError);
});
