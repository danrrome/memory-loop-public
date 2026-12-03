import test from "node:test";
import assert from "node:assert/strict";
import { journeyFixture, journeyConfigured, mutation } from "./helpers/journey";
import { isDeck, loadDecks } from "../src/product/decks";
test(
  "acceptance starts with two clean owners and two independent sessions of one owner",
  { skip: !journeyConfigured },
  async () => {
    const f = await journeyFixture();
    try {
      assert.equal(f.a.owner, f.second.owner);
      assert.notEqual(f.a.owner, f.b.owner);
      assert.equal(f.a.profile.onboarding_completed, false);
      assert.deepEqual(await loadDecks(f.a.api, f.a.owner), []);
      assert.deepEqual(await loadDecks(f.b.api, f.b.owner), []);
      const d = await f.a.api.request(
        f.a.owner,
        "/decks",
        isDeck,
        mutation("POST", "/decks", { path: "Acceptance", daily_new_limit: 2 }),
      );
      assert.equal((await loadDecks(f.second.api, f.second.owner))[0].id, d.id);
      assert.deepEqual(await loadDecks(f.b.api, f.b.owner), []);
    } finally {
      await f.close();
    }
  },
);
