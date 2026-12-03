import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_STUDY_TIME_ZONE,
  configuredStudyTimeZone,
  studyDayBounds,
  studyDayAfter,
  studyDaysBetween,
} from "../src/day-boundary.mjs";

test("учебный день сбрасывается в полночь Europe/London", () => {
  assert.equal(DEFAULT_STUDY_TIME_ZONE, "Europe/London");
  assert.equal(configuredStudyTimeZone(), "Europe/London");

  const summer = studyDayBounds(new Date("2026-08-30T12:00:00.000Z"));
  assert.equal(summer.start.toISOString(), "2026-08-29T23:00:00.000Z");
  assert.equal(summer.end.toISOString(), "2026-08-30T23:00:00.000Z");

  const winter = studyDayBounds(new Date("2026-01-15T12:00:00.000Z"));
  assert.equal(winter.start.toISOString(), "2026-01-15T00:00:00.000Z");
  assert.equal(winter.end.toISOString(), "2026-01-16T00:00:00.000Z");
});

test("календарный день учитывает DST Молдовы и UK", () => {
  const moldovaTransition = studyDayBounds(
    new Date("2026-03-29T12:00:00.000Z"),
    "Europe/Chisinau",
  );
  assert.equal(moldovaTransition.start.toISOString(), "2026-03-28T22:00:00.000Z");
  assert.equal(moldovaTransition.end.toISOString(), "2026-03-29T21:00:00.000Z");

  const londonTransition = studyDayBounds(
    new Date("2026-03-29T12:00:00.000Z"),
    "Europe/London",
  );
  assert.equal(londonTransition.start.toISOString(), "2026-03-29T00:00:00.000Z");
  assert.equal(londonTransition.end.toISOString(), "2026-03-29T23:00:00.000Z");
});

test("некорректное время не создаёт скрытый учебный день", () => {
  assert.throws(() => studyDayBounds(new Date("invalid")), /Некорректное время/);
});

test("интервал N дней назначается на полночь целевой даты, включая DST и високосный год", () => {
  for (const [from, days, expected] of [
    ["2026-09-28T18:00:00Z", 1, "2026-09-28T23:00:00.000Z"],
    ["2026-09-28T18:00:00Z", 10, "2026-10-07T23:00:00.000Z"],
    ["2026-03-28T23:30:00Z", 2, "2026-03-29T23:00:00.000Z"],
    ["2026-10-24T23:30:00Z", 1, "2026-10-26T00:00:00.000Z"],
    ["2028-02-28T19:00:00Z", 2, "2028-03-01T00:00:00.000Z"],
    ["2026-12-31T19:00:00Z", 1, "2027-01-01T00:00:00.000Z"],
  ]) {
    const due = studyDayAfter(from, days, "Europe/London");
    assert.equal(due.toISOString(), expected);
    assert.equal(studyDaysBetween(from, due, "Europe/London"), days);
  }
  assert.throws(() => studyDayAfter(new Date(), -1), RangeError);
  assert.throws(() => studyDayAfter(new Date(), 1.5), RangeError);
});
