import test from "node:test";
import assert from "node:assert/strict";
import { isStatistics, statisticsPath } from "../src/statistics/types";
import { statisticsFixture } from "./helpers/statistics";
test("the mobile contract accepts actual aggregate output and rejects invalid dates, counts and empty percentages", async () => {
  const s = await statisticsFixture();
  assert.equal(isStatistics(s), true);
  assert.match(
    statisticsPath({ period: "all", deck_id: "12", include_children: false }),
    /deck_id=12/,
  );
  for (const change of [
    (x: typeof s) => {
      x.today.answers = -1;
    },
    (x: typeof s) => {
      x.recall.percent = 100;
    },
    (x: typeof s) => {
      x.range.timeZone = "Wrong/Zone";
    },
    (x: typeof s) => {
      x.daily[0].date = "2026-01-01";
    },
    (x: typeof s) => {
      x.forecast.days[2].cards = NaN;
    },
  ]) {
    const copy = structuredClone(s);
    change(copy);
    assert.equal(isStatistics(copy), false);
  }
});
