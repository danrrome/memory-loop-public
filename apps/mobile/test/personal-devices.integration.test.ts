import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AuthSessionController } from "../src/auth/session-controller";
import { establishProductSession, isProfile } from "../src/auth/session-api";
import {
  AuthenticatedClient,
  type MutationIntent,
} from "../src/api/authenticated-client";
import { isDeck, loadDecks } from "../src/product/decks";

test(
  "two independent device sessions share profile, deck tree and limits, with another owner isolated",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const moduleUrl = new URL(
      "../../../test/helpers/product-device-server.mjs",
      import.meta.url,
    ).href;
    const { deviceServer } = await import(moduleUrl),
      server = await deviceServer();
    try {
      const devices = [];
      for (const token of server.tokens) {
        const controller = new AuthSessionController(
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
        await controller.start();
        assert.equal(
          controller.snapshot().status,
          "signed-in",
          controller.snapshot().message || "No session",
        );
        const profile = controller.snapshot().profile!;
        devices.push({
          controller,
          profile,
          api: new AuthenticatedClient(server.base, controller),
        });
      }
      const [a, b, other] = devices;
      assert.equal(a.profile.id, b.profile.id);
      assert.notEqual(a.profile.id, other.profile.id);
      const mutation = (
        method: MutationIntent["method"],
        path: string,
        body?: unknown,
      ): MutationIntent => ({ method, path, body, key: randomUUID() });
      const changed = await a.api.request(
        a.profile.id,
        "/me",
        isProfile,
        mutation("PATCH", "/me", {
          expected_version: a.profile.version,
          display_name: "Two devices",
          interface_language: "en",
          translation_language: "ru",
          study_languages: ["en", "ja"],
          study_time_zone: "Asia/Tokyo",
          onboarding_completed: true,
        }),
      );
      assert.deepEqual(
        await b.api.request(b.profile.id, "/me", isProfile),
        changed,
      );
      await assert.rejects(
        b.api.request(
          b.profile.id,
          "/me",
          isProfile,
          mutation("PATCH", "/me", {
            expected_version: b.profile.version,
            display_name: "Stale edit",
          }),
        ),
        { code: "STALE_VERSION" },
      );
      const root = await a.api.request(
        a.profile.id,
        "/decks",
        isDeck,
        mutation("POST", "/decks", { path: "IELTS", daily_new_limit: 0 }),
      );
      const child = await a.api.request(
        a.profile.id,
        "/decks",
        isDeck,
        mutation("POST", "/decks", {
          path: "IELTS::Verbs",
          daily_new_limit: 3,
        }),
      );
      const intent = mutation("PATCH", "/decks/" + root.id, {
        expected_version: root.version,
        path: "Exam",
        daily_new_limit: 7,
      });
      const changedDeck = await a.api.request(
        a.profile.id,
        intent.path,
        isDeck,
        intent,
      );
      assert.deepEqual(
        await a.api.request(a.profile.id, intent.path, isDeck, intent),
        changedDeck,
      );
      const secondRead = await loadDecks(b.api, b.profile.id);
      assert.deepEqual(
        secondRead.map((d) => [d.path, d.daily_new_limit]),
        [
          ["Exam", 7],
          ["Exam::Verbs", 3],
        ],
      );
      assert.equal(secondRead[1].id, child.id);
      const foreign = await other.api.request(
        other.profile.id,
        "/decks",
        isDeck,
        mutation("POST", "/decks", { path: "IELTS", daily_new_limit: 11 }),
      );
      assert.deepEqual(
        (await loadDecks(other.api, other.profile.id)).map((d) => d.path),
        ["IELTS"],
      );
      await assert.rejects(
        a.api.request(a.profile.id, "/decks/" + foreign.id, isDeck),
        { code: "NOT_FOUND" },
      );
      const confirmed = await b.api.request(b.profile.id, "/me", isProfile);
      b.controller.acceptProfile(confirmed);
      assert.equal(b.controller.snapshot().profile?.onboarding_completed, true);
      b.controller.forgetLocalSession();
      assert.equal(b.controller.snapshot().profile, null);
    } finally {
      await server.close();
    }
  },
);
