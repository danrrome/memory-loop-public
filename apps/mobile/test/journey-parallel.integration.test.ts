import test from "node:test";
import assert from "node:assert/strict";
import { journeyFixture, journeyConfigured, mutation } from "./helpers/journey";
import { isDeck, loadDecks } from "../src/product/decks";
test(
  "parallel account/session requests scope identical operation IDs and revoke only the selected session",
  { skip: !journeyConfigured },
  async () => {
    const f = await journeyFixture();
    try {
      const intent = mutation("POST", "/decks", {
        path: "Concurrent",
        daily_new_limit: 2,
      });
      const [a, repeated, b] = await Promise.all([
        f.a.api.request(f.a.owner, "/decks", isDeck, intent),
        f.second.api.request(f.second.owner, "/decks", isDeck, intent),
        f.b.api.request(f.b.owner, "/decks", isDeck, intent),
      ]);
      assert.deepEqual(a, repeated);
      assert.notEqual(a.id, b.id);
      await Promise.all(
        Array.from({ length: 8 }, async (_, i) => {
          const actor = i % 2 ? f.a : f.b,
            own = i % 2 ? a : b,
            foreign = i % 2 ? b : a;
          assert.equal((await loadDecks(actor.api, actor.owner)).length, 1);
          assert.equal(
            (await actor.api.request(actor.owner, "/decks/" + own.id, isDeck))
              .id,
            own.id,
          );
          await assert.rejects(
            actor.api.request(actor.owner, "/decks/" + foreign.id, isDeck),
            { code: "NOT_FOUND" },
          );
        }),
      );
      const revoked = await fetch(f.server.base + "/auth/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + f.a.token },
      });
      assert.equal(revoked.status, 200);
      await assert.rejects(loadDecks(f.a.api, f.a.owner), {
        code: "UNAUTHENTICATED",
      });
      assert.equal((await loadDecks(f.second.api, f.second.owner))[0].id, a.id);
      assert.equal((await loadDecks(f.b.api, f.b.owner))[0].id, b.id);
      const counts = (
        await f.server.f.admin.query(
          "SELECT user_id,count(*)::int AS n FROM product.decks WHERE user_id=ANY($1::uuid[]) GROUP BY user_id",
          [[f.a.owner, f.b.owner]],
        )
      ).rows;
      assert.deepEqual(
        counts.map((r: { n: number }) => r.n),
        [1, 1],
      );
      assert.equal(
        (await f.server.f.api.query("SELECT * FROM product.decks")).rowCount,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
