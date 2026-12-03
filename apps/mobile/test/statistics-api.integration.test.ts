import test from "node:test";
import assert from "node:assert/strict";
import { AuthSessionController } from "../src/auth/session-controller";
import { establishProductSession,revokeProductSession } from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
import { isStatistics, statisticsPath } from "../src/statistics/types";
test(
  "real statistics agrees on two device sessions, isolates another owner and exposes only aggregate measures",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const serverUrl = new URL(
        "../../../test/helpers/product-device-server.mjs",
        import.meta.url,
      ).href,
      fixtureUrl = new URL(
        "../../../test/helpers/product-statistics-fixture.mjs",
        import.meta.url,
      ).href;
    const { deviceServer } = await import(serverUrl),
      { seedStatistics, statisticsNow } = await import(fixtureUrl),
      server = await deviceServer({ clock: () => statisticsNow });
    try {
      const fixture = await seedStatistics(server.f),
        clients = [];
      for (const token of server.tokens) {
        const auth = new AuthSessionController(
          {
            getSession: async () => ({
              data: { session: { access_token: token } },
            }),
            onAuthStateChange: () => ({
              data: { subscription: { unsubscribe() {} } },
            }),
            startAutoRefresh() {},
            stopAutoRefresh() {},
            signOut: async () => ({}),
          },
          true,
          (t) =>
            establishProductSession(
              { environment: "development", apiBaseUrl: server.base },
              t,
            ),
        );
        await auth.start();
        clients.push({
          auth,
          owner: auth.snapshot().profile!.id,
          api: new AuthenticatedClient(server.base, auth),
        });
      }
      const [a, second, b] = clients,
        path = statisticsPath({
          period: "7",
          deck_id: "",
          include_children: true,
        });
      const [first, same, other] = await Promise.all([
        a.api.request(a.owner, path, isStatistics),
        second.api.request(second.owner, path, isStatistics),
        b.api.request(b.owner, path, isStatistics),
      ]);
      assert.deepEqual(first, same);
      assert.equal(first.today.answers, 4);
      assert.equal(other.today.answers, 1);
      assert.equal(first.recall.percent, 200 / 3);
      assert.equal(first.ratings.find((r) => r.rating === 2)?.count, 1);
      await assert.rejects(
        a.api.request(
          a.owner,
          statisticsPath({
            period: "7",
            deck_id: fixture.other.deck.id,
            include_children: true,
          }),
          isStatistics,
        ),
        { code: "NOT_FOUND" },
      );
      const forbidden = new Set([
        "time_ms",
        "duration_ms",
        "hourly",
        "card_history",
        "stability",
        "difficulty",
        "retrievability",
      ]);
      function inspect(v: unknown) {
        if (v && typeof v === "object")
          for (const [key, child] of Object.entries(v)) {
            assert.equal(forbidden.has(key), false);
            inspect(child);
          }
      }
      inspect(first);
      assert.equal(JSON.stringify(first).includes("root-secret"), false);
      assert.equal(JSON.stringify(first).includes("other-secret"), false);
      await revokeProductSession({environment:'development',apiBaseUrl:server.base},server.tokens[0]);
      a.auth.forgetLocalSession();
      await assert.rejects(a.api.request(a.owner, path, isStatistics), {
        code: "SESSION_CHANGED",
      });
      assert.equal(
        (await second.api.request(second.owner, path, isStatistics)).summary
          .answers,
        6,
      );
    } finally {
      await server.close();
    }
  },
);
