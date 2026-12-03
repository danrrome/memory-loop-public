import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AuthSessionController } from "../src/auth/session-controller";
import { establishProductSession } from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
import { StudyController } from "../src/study/controller";
import { createPendingStorage } from "../src/study/pending-storage";
import { createVolatileStorage } from "../src/auth/volatile-storage";
import { isQueue } from "../src/study/types";
import { isReceipt } from "../src/study/review-action";
test(
  "real signed-in study recovers a lost POST confirmation and rejects another device stale answer",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const moduleUrl = new URL(
      "../../../test/helpers/product-card-fixture.mjs",
      import.meta.url,
    ).href;
    const { cardFixture, virtualFetch, virtualApi } = await import(moduleUrl),
      server = await cardFixture();
    try {
      const card = server.collections.a.cards[0],
        deck = server.collections.a.deck;
      await server.f.admin.query(
        "UPDATE product.cards SET state=2,stability=5,difficulty=5,reps=2,scheduled_days=5,last_review=now()-interval '7 days',due=now()-interval '1 day' WHERE id=$1",
        [card.id],
      );
      let lost = false,
        posts = 0;
      const clients = [];
      for (const [index, token] of server.tokens.entries()) {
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
        const fetcher = virtualFetch(server);
        clients.push({
          auth,
          owner: auth.snapshot().profile!.id,
          api: new AuthenticatedClient(
            virtualApi,
            auth,
            async (input, init) => {
              const r = await fetcher(input, init);
              if (
                index === 0 &&
                init?.method === "POST" &&
                new URL(String(input)).pathname.endsWith("/reviews")
              ) {
                posts++;
                if (!lost) {
                  lost = true;
                  throw Error("response lost after server commit");
                }
              }
              return r;
            },
          ),
        });
      }
      const [a, second, other] = clients,
        scope = { deck_id: String(deck.id), include_children: false },
        store = createPendingStorage(createVolatileStorage(), "test-api"),
        c = new StudyController(a.owner, scope, a.api, store, randomUUID);
      const stale = await second.api.request(
        second.owner,
        `/study/next?deck_id=${deck.id}`,
        isQueue,
      );
      assert.equal(stale.card!.id, String(card.id));
      await c.start();
      assert.equal(c.snapshot().status, "front");
      c.reveal();
      await c.grade(4);
      assert.equal(c.snapshot().status, "uncertain");
      assert.equal(posts, 1);
      const pending = await store.read(a.owner);
      assert.ok(pending);
      c.stop();
      await a.auth.retry();
      const reopened = new StudyController(a.owner, scope, a.api, store, () => {
        throw Error("Do not create another review");
      });
      await reopened.start();
      assert.equal(reopened.snapshot().answered, 1);
      assert.equal(reopened.snapshot().status, "complete");
      assert.equal(posts, 1);
      assert.equal(await store.read(a.owner), null);
      await assert.rejects(
        second.api.request(second.owner, "/reviews", isReceipt, {
          method: "POST",
          path: "/reviews",
          key: randomUUID(),
          body: {
            review_id: randomUUID(),
            card_id: stale.card!.id,
            expected_version: stale.card!.version,
            expected_note_version: stale.card!.note_version,
            rating: 3,
          },
        }),
        { code: "STALE_VERSION" },
      );
      await assert.rejects(
        other.api.request(
          other.owner,
          `/study/next?deck_id=${deck.id}`,
          isQueue,
        ),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(
        other.api.request(
          other.owner,
          "/reviews/" + pending.body.review_id,
          isReceipt,
        ),
        { code: "NOT_FOUND" },
      );
      for (const table of [
        "review_log",
        "statistics_events",
        "review_receipts",
      ])
        assert.equal(
          (
            await server.f.admin.query(
              `SELECT count(*)::int AS n FROM product.${table} WHERE user_id=$1`,
              [a.owner],
            )
          ).rows[0].n,
          1,
        );
    } finally {
      await server.close();
    }
  },
);
