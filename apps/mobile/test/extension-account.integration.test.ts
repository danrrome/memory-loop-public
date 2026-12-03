import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AuthSessionController } from "../src/auth/session-controller";
import { establishProductSession } from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
import { isNote, isCardPage } from "../src/notes/types";
import { isStatistics } from "../src/statistics/types";
test(
  "extension-created notes are shared by two mobile sessions of their owner and isolated from another account",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const load = (path: string) =>
        import(new URL("../../../" + path, import.meta.url).href),
      { clientFixture } = await load("test/helpers/product-client-fixture.mjs"),
      { seedCollection } = await load(
        "test/helpers/product-isolation-fixture.mjs",
      ),
      h = await clientFixture();
    const controllers: AuthSessionController[] = [];
    try {
      const a = await seedCollection(h.f, h.f.a),
        b = await seedCollection(h.f, h.f.b),
        clients = [];
      for (const identity of [
        h.f.a.identity,
        { ...h.f.a.identity, sessionId: randomUUID() },
        h.f.b.identity,
      ]) {
        const token = await h.token(identity),
          auth = new AuthSessionController(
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
                { environment: "development", apiBaseUrl: h.base },
                t,
              ),
          );
        await auth.start();
        controllers.push(auth);
        clients.push({
          owner: auth.snapshot().profile!.id,
          api: new AuthenticatedClient(h.base, auth),
        });
      }
      const [first, second, other] = clients,
        extension = await h.login("extension", "a"),
        key = randomUUID(),
        options = {
          method: "POST",
          bearer: extension.token,
          body: {
            deck_id: a.deck.id,
            word: "from-browser-extension",
            assist: "none",
          },
          headers: { "Idempotency-Key": key },
        };
      const response = await h.request("/captures", options);
      assert.equal(response.status, 201);
      const capture = await response.json();
      assert.deepEqual(
        await (await h.request("/captures", options)).json(),
        capture,
      );
      const [n1, n2] = await Promise.all([
        first.api.request(first.owner, "/notes/" + capture.note_id, isNote),
        second.api.request(second.owner, "/notes/" + capture.note_id, isNote),
      ]);
      assert.deepEqual(n1, n2);
      assert.equal(n1.fields.word, "from-browser-extension");
      // Three different session transports share versions, not just note counts.
      const web = await h.login("web", "a");
      const path = "/notes/" + capture.note_id;
      assert.deepEqual(
        await (await h.request(path, { cookie: web.cookie })).json(),
        n1,
      );
      const webEdit = {
        expected_version: n1.version,
        fields: { meaning_ru: "Правка из веба" },
      };
      assert.equal(
        (
          await h.request(path, {
            method: "PATCH",
            cookie: web.cookie,
            body: webEdit,
            headers: { "Idempotency-Key": randomUUID() },
          })
        ).status,
        403,
      );
      const webChanged = await h.request(path, {
        method: "PATCH",
        cookie: web.cookie,
        csrf: web.csrf,
        body: webEdit,
        headers: { "Idempotency-Key": randomUUID() },
      });
      assert.equal(webChanged.status, 200);
      const mobileRead = await second.api.request(second.owner, path, isNote);
      assert.equal(mobileRead.fields.meaning_ru, "Правка из веба");
      const mobileChanged = await first.api.request(first.owner, path, isNote, {
        method: "PATCH",
        path,
        key: randomUUID(),
        body: {
          expected_version: mobileRead.version,
          fields: { meaning_en: "Changed on the phone" },
        },
      });
      // Capture credentials are deliberately narrower than a full mobile login.
      assert.equal(
        (await h.request(path, { bearer: extension.token })).status,
        403,
      );
      const extensionDecks = await (
        await h.request("/decks", { bearer: extension.token })
      ).json();
      assert.ok(
        extensionDecks.items.some((d: { id: string }) => d.id === a.deck.id),
      );
      const webRead = await (
        await h.request(path, { cookie: web.cookie })
      ).json();
      assert.equal(webRead.version, mobileChanged.version);
      assert.deepEqual(webRead.fields, mobileChanged.fields);
      assert.equal(webRead.fields.meaning_en, "Changed on the phone");
      assert.equal(
        (
          await h.request(path, {
            method: "PATCH",
            cookie: web.cookie,
            csrf: web.csrf,
            body: webEdit,
            headers: { "Idempotency-Key": randomUUID() },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await first.api.request(
            first.owner,
            "/notes/" + capture.note_id + "/cards",
            isCardPage,
          )
        ).items.length,
        4,
      );
      await assert.rejects(
        other.api.request(other.owner, "/notes/" + capture.note_id, isNote),
        { code: "NOT_FOUND" },
      );
      const ownStats = await first.api.request(
          first.owner,
          "/statistics?period=7",
          isStatistics,
        ),
        otherStats = await other.api.request(
          other.owner,
          "/statistics?period=7",
          isStatistics,
        );
      assert.equal(ownStats.collection.notes, 2);
      assert.equal(otherStats.collection.notes, 1);
      assert.equal(
        (
          await h.request("/captures", {
            ...options,
            headers: { "Idempotency-Key": randomUUID() },
            body: { ...options.body, deck_id: b.deck.id },
          })
        ).status,
        404,
      );
      await h.request("/auth/extension/session", {
        method: "DELETE",
        bearer: extension.token,
      });
      assert.equal((await h.request(path, { cookie: web.cookie })).status, 200);
      assert.equal(
        (
          await h.request("/captures", {
            ...options,
            headers: { "Idempotency-Key": randomUUID() },
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await second.api.request(
            second.owner,
            "/notes/" + capture.note_id,
            isNote,
          )
        ).id,
        capture.note_id,
      );
    } finally {
      for (const c of controllers) c.stop();
      await h.close();
    }
  },
);
