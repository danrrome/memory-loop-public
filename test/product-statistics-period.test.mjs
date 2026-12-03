import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import {
  seedStatistics,
  allStatisticsData,
  statisticsNow,
} from "./helpers/product-statistics-fixture.mjs";
import {
  statisticsActivity,
  statisticsCollection,
  statisticsForecast,
  statisticsRecall,
} from "../src/statistics.mjs";
test(
  "bounded PostgreSQL periods match the established statistics calculation, retaining all-time first answers",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      await seedStatistics(f);
      const data = await allStatisticsData(f, f.a),
        before = data.cards;
      for (const period of ["7", "30", "90", "365", "all"]) {
        const options = { period, now: statisticsNow, timeZone: "Asia/Tokyo" },
          { periodEvents, ...activity } = statisticsActivity(data, options),
          expected = {
            scope: data.scope,
            ...activity,
            ...statisticsCollection(data, activity.range),
            forecast: statisticsForecast(data, options),
            ...statisticsRecall(periodEvents, activity.range),
          };
        const actual = await apiRequest(
          f,
          "GET",
          "/api/v1/statistics?period=" + period,
          { clock: () => statisticsNow },
        );
        assert.equal(actual.status, 200);
        assert.deepEqual(actual.json(), expected);
      }
      const result = (
        await apiRequest(f, "GET", "/api/v1/statistics?period=7", {
          clock: () => statisticsNow,
        })
      ).json();
      assert.equal(result.summary.answers, 6);
      assert.equal(result.today.answers, 4);
      assert.equal(result.today.introduced, 3);
      assert.equal(
        result.added.reduce((sum, day) => sum + day.notes, 0),
        1,
      );
      assert.equal(
        result.daily.reduce((sum, day) => sum + day.introduced, 0),
        3,
      );
      assert.equal(result.collection.startedNotes, 2);
      assert.equal(result.recall.total, 3);
      assert.equal(result.forecast.overdue, 2);
      assert.equal(result.forecast.today, 1);
      assert.deepEqual((await allStatisticsData(f, f.a)).cards, before);
    } finally {
      await f.close();
    }
  },
);
test(
  "statistics scope follows current note ownership and branch membership, preserving deleted collection events",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const data = await seedStatistics(f),
        get = async (query) =>
          await apiRequest(f, "GET", "/api/v1/statistics?period=7" + query, {
            clock: () => statisticsNow,
          });
      assert.equal(
        (
          await get("&deck_id=" + data.root.deck.id + "&include_children=false")
        ).json().summary.answers,
        4,
      );
      assert.equal(
        (
          await get("&deck_id=" + data.root.deck.id + "&include_children=true")
        ).json().summary.answers,
        6,
      );
      assert.equal((await get("&deck_id=" + data.other.deck.id)).status, 404);
      await apiRequest(f, "PATCH", "/api/v1/notes/" + data.child.note.id, {
        body: { expected_version: 1, deck_id: data.root.deck.id },
      });
      assert.equal(
        (await get("&deck_id=" + data.root.deck.id)).json().summary.answers,
        6,
      );
      assert.equal(
        (await get("&deck_id=" + data.child.deck.id)).json().summary.answers,
        0,
      );
      await apiRequest(
        f,
        "DELETE",
        `/api/v1/notes/${data.root.note.id}?expected_version=1`,
      );
      assert.equal((await get("")).json().summary.answers, 6);
      assert.equal(
        (await get("&deck_id=" + data.root.deck.id)).json().summary.answers,
        2,
      );
      assert.equal(
        (await get("")).data.includes(Buffer.from("other-secret")),
        false,
      );
    } finally {
      await f.close();
    }
  },
);
