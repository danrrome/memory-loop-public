import test from "node:test";
import assert from "node:assert/strict";
import { BrowserController } from "../src/notes/browser-controller";
import type { AuthenticatedClient } from "../src/api/authenticated-client";
const filter = { q: "", deck_id: "", include_children: true },
  card = (id: string) => ({
    id,
    version: 1,
    note_id: id,
    note_version: 1,
    deck_id: "1",
    template_ord: 0,
    state: "new",
    due: "2026-10-14T00:00:00Z",
    word: id,
  });
test("a new search aborts its predecessor and ignores its late response", async () => {
  const requests: Array<{
    signal: AbortSignal;
    resolve: (v: unknown) => void;
  }> = [];
  const api = {
    read: (
      _o: string,
      _p: string,
      _v: unknown,
      options: { signal: AbortSignal },
    ) =>
      new Promise((resolve) =>
        requests.push({ signal: options.signal, resolve }),
      ),
  } as unknown as AuthenticatedClient;
  const c = new BrowserController(api, "a"),
    old = c.search({ ...filter, q: "old" }),
    latest = c.search({ ...filter, q: "new" });
  assert.equal(requests[0].signal.aborted, true);
  requests[1].resolve({ items: [card("2")], next_cursor: null });
  await latest;
  requests[0].resolve({ items: [card("1")], next_cursor: "old-cursor" });
  await old;
  assert.deepEqual(
    c.snapshot().page?.items.map((c) => c.id),
    ["2"],
  );
});
test("additional pages preserve existing cards and deduplicate without mixing filters", async () => {
  const paths: string[] = [],
    pages = [
      { items: [card("1")], next_cursor: "cursorA" },
      { items: [card("1"), card("2")], next_cursor: null },
      { items: [], next_cursor: null },
    ];
  const api = {
    read: async (_o: string, path: string) => {
      paths.push(path);
      return pages.shift();
    },
  } as unknown as AuthenticatedClient;
  const c = new BrowserController(api, "a");
  await c.search(filter);
  await c.more();
  assert.match(paths[1], /cursor=cursorA/);
  assert.deepEqual(
    c.snapshot().page?.items.map((c) => c.id),
    ["1", "2"],
  );
  await c.search({ ...filter, deck_id: "7" });
  assert.deepEqual(c.snapshot().page?.items, []);
  assert.ok(!paths[2].includes("cursor="));
});
test("a failed next page keeps loaded data and allows retrying the same cursor", async () => {
  let calls = 0;
  const paths: string[] = [];
  const api = {
    read: async (_o: string, path: string) => {
      paths.push(path);
      if (++calls === 2) throw Error("network");
      return {
        items: [card(String(calls))],
        next_cursor: calls === 1 ? "next" : null,
      };
    },
  } as unknown as AuthenticatedClient;
  const c = new BrowserController(api, "a");
  await c.search(filter);
  await c.more();
  assert.equal(c.snapshot().page?.items[0].id, "1");
  await c.more();
  assert.equal(paths[1], paths[2]);
  assert.deepEqual(
    c.snapshot().page?.items.map((c) => c.id),
    ["1", "3"],
  );
});
