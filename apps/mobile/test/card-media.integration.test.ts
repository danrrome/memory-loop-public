import test from "node:test";
import assert from "node:assert/strict";
import { AuthSessionController } from "../src/auth/session-controller";
import { establishProductSession } from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
import { isPresentation } from "../src/cards/validate";
import { createMediaResource } from "../src/cards/media-resource";
test(
  "real owned card media uses session-bound tickets and clears revoked access",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const url = new URL(
      "../../../test/helpers/product-card-fixture.mjs",
      import.meta.url,
    ).href;
    const { cardFixture, virtualFetch, virtualApi } = await import(url),
      server = await cardFixture();
    try {
      const clients = [];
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
        clients.push({
          controller,
          owner: controller.snapshot().profile!.id,
          api: new AuthenticatedClient(
            virtualApi,
            controller,
            virtualFetch(server),
          ),
        });
      }
      const [a, second, b] = clients,
        c = server.collections.a;
      for (const card of c.cards) {
        const p = await a.api.request(
          a.owner,
          "/cards/" + card.id + "/presentation",
          isPresentation,
        );
        assert.equal(
          p.front.blocks.some((block) => block.role === "usage"),
          false,
        );
        assert.equal(
          p.back.blocks.some((block) => block.role === "usage"),
          true,
        );
      }
      for (const [index, bytes] of [
        [0, server.image],
        [1, server.audio],
      ] as const) {
        assert.deepEqual(
          Buffer.from(await a.api.download(a.owner, c.assets[index])),
          bytes,
        );
        assert.deepEqual(
          Buffer.from(await second.api.download(second.owner, c.assets[index])),
          bytes,
        );
        await assert.rejects(b.api.download(b.owner, c.assets[index]));
      }
      const request = (path: string, token = server.tokens[0]) =>
        fetch(server.base + path, {
          headers: { Authorization: "Bearer " + token },
        });
      const ticket = await (
        await request("/media/" + c.assets[0].asset_id + "/download")
      ).json();
      const path =
        new URL(ticket.url).pathname.slice("/api/v1".length) +
        new URL(ticket.url).search;
      assert.equal((await request(path, server.tokens[1])).status, 404);
      assert.equal((await request(path)).status, 200);
      const media = await createMediaResource(
        new Uint8Array(server.image),
        "image/png",
      );
      assert.equal((await fetch(media.uri)).ok, true);
      media.dispose();
      await assert.rejects(fetch(media.uri));
      await fetch(server.base + "/auth/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + server.tokens[0] },
      });
      await assert.rejects(a.api.download(a.owner, c.assets[0]));
      assert.equal(a.controller.snapshot().profile, null);
    } finally {
      await server.close();
    }
  },
);
