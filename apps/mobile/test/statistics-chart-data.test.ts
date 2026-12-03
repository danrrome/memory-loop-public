import test from "node:test";
import assert from "node:assert/strict";
import {
  groupDays,
  calendarMonth,
  bucketTotal,
} from "../src/statistics/chart-data";
test("grouping long periods preserves every series and chronological range without dropped last days", () => {
  const rows = Array.from({ length: 365 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    learning: i % 3,
    review: 2,
    relearning: i % 2,
  }));
  const grouped = groupDays(rows, ["learning", "review", "relearning"]);
  assert.ok(grouped.length <= 24);
  assert.equal(grouped[0].start, rows[0].date);
  assert.equal(grouped.at(-1)?.end, rows.at(-1)?.date);
  for (const key of ["learning", "review", "relearning"] as const)
    assert.equal(
      grouped.reduce((s, b) => s + b.values[key], 0),
      rows.reduce((s, r) => s + r[key], 0),
    );
  assert.equal(
    grouped.reduce((s, b) => s + bucketTotal(b), 0),
    rows.reduce((s, r) => s + r.learning + r.review + r.relearning, 0),
  );
});
test("month grid respects Monday columns and leap days without converting study dates through a device time zone", () => {
  assert.equal(calendarMonth("2024-02").filter(Boolean).length, 29);
  assert.equal(calendarMonth("2026-02").filter(Boolean).length, 28);
  assert.equal(calendarMonth("2026-10")[3], "2026-10-01");
});
