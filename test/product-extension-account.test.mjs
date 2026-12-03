import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { isolationConfigured } from "./helpers/product-isolation-fixture.mjs";
import { clientFixture } from "./helpers/product-client-fixture.mjs";
function area(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) {
      if (typeof keys === "string") keys = [keys];
      return Object.fromEntries(keys.map((k) => [k, data[k]]));
    },
    async set(values) {
      Object.assign(data, values);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
    async setAccessLevel(value) {
      assert.equal(value.accessLevel, "TRUSTED_CONTEXTS");
    },
  };
}
test(
  "both extension packages share the same auth transport, persist no password and clear private session state on logout",
  { skip: !isolationConfigured },
  async () => {
    const h = await clientFixture();
    try {
      const source = await readFile(
        new URL("../extension-chrome/account.js", import.meta.url),
        "utf8",
      );
      assert.equal(
        source,
        await readFile(
          new URL("../extension-firefox/account.js", import.meta.url),
          "utf8",
        ),
      );
      const context = vm.createContext({
        URL,
        crypto: webcrypto,
        AbortSignal,
        fetch,
      });
      vm.runInContext(source, context);
      const local = area({ serverUsername: "old-user", deckId: 9 }),
        session = area({ serverConnection: { password: "old-password" } }),
        webext = { storage: { local, session } };
      let offline = false;
      const account = context.MemoryLoopAccount.create({
        webext,
        fetcher: (url, options) => {
          if (offline) throw Error("offline");
          return fetch(url, {
            ...options,
            headers: { ...options.headers, Origin: h.extensionOrigins[0] },
          });
        },
      });
      await account.initialize();
      assert.equal(local.data.serverUsername, undefined);
      assert.equal(session.data.serverConnection, undefined);
      const a = await account.login({
        serverUrl: h.origin,
        email: "a@example.test",
        password: "synthetic-password",
      });
      assert.equal(a.profile.id, h.f.a.context.userId);
      assert.equal(a.token, undefined);
      assert.equal(
        JSON.stringify(session.data).includes("synthetic-password"),
        false,
      );
      assert.equal(JSON.stringify(local.data).includes(a.profile.id), false);
      await session.set({
        productDeck: "old",
        productCaptures: { word: "private" },
      });
      offline = true;
      await assert.rejects(account.logout(), /выход на сервере не подтверждён/);
      assert.equal(session.data.productAccount, undefined);
      assert.equal(session.data.productCaptures, undefined);
      assert.ok(session.data.pendingRevocation);
      offline = false;
      await account.logout();
      assert.equal(session.data.pendingRevocation, undefined);
      const b = await account.login({
        serverUrl: h.origin,
        email: "b@example.test",
        password: "synthetic-password",
      });
      assert.equal(b.profile.id, h.f.b.context.userId);
      await assert.rejects(
        account.request("/api/v1/decks", { scope: a }),
        /Аккаунт изменился/,
      );
      await account.logout();
      assert.equal((await account.status()).signedIn, false);
    } finally {
      await h.close();
    }
  },
);
