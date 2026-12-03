import test from "node:test";
import assert from "node:assert/strict";
import { loadDecks, isDeck, deckUrl } from "../src/product/decks";
import type { AuthenticatedClient } from "../src/api/authenticated-client";
const deck = {
  id: "1",
  version: 1,
  path: "IELTS",
  daily_new_limit: 10,
  counters: { new: 3, learn: 0, due: 0 },
};
test("paged deck list never mixes owner or duplicates pages", async () => {
  const calls: string[] = [];
  const api = {
    request: async (owner: string, path: string) => {
      assert.equal(owner, "a");
      calls.push(path);
      return calls.length === 1
        ? { items: [deck], next_cursor: "next cursor" }
        : { items: [{ ...deck, id: "2" }], next_cursor: null };
    },
  } as unknown as AuthenticatedClient;
  assert.equal((await loadDecks(api, "a")).length, 2);
  assert.match(calls[1], /cursor=next%20cursor/);
  const broken = {
    request: async () => ({ items: [deck], next_cursor: "same" }),
  } as unknown as AuthenticatedClient;
  await assert.rejects(loadDecks(broken, "a"), { code: "INVALID_RESPONSE" });
});
test("deck counters and resource paths validate before use", () => {
  assert.equal(isDeck(deck), true);
  assert.equal(isDeck({ ...deck, counters: { new: -1 } }), false);
  assert.throws(() => deckUrl("../me"));
});

test("tree keeps parent before descendants regardless of page order", async () => {
  const { deckTree } = await import("../src/product/decks");
  const tree = deckTree([{ ...deck, id: "2", path: "IELTS::Verbs" }, deck]);
  assert.deepEqual(
    tree.map((row) => [row.name, row.depth, row.hasChildren]),
    [
      ["IELTS", 0, true],
      ["Verbs", 1, false],
    ],
  );
  assert.throws(() => deckTree([{ ...deck, path: "Missing::Child" }]), {
    code: "INVALID_RESPONSE",
  });
});

test("deck segments and parent choices prevent malformed paths and cycles", async () => {
  const { composeDeckPath, eligibleParents } =
    await import("../src/product/decks");
  assert.equal(composeDeckPath(" Verbs ", "IELTS"), "IELTS::Verbs");
  assert.equal(composeDeckPath("one::two"), null);
  assert.equal(composeDeckPath("x".repeat(81)), null);
  assert.deepEqual(
    eligibleParents(
      [
        deck,
        { ...deck, id: "2", path: "IELTS::Verbs" },
        { ...deck, id: "3", path: "Vocabulary" },
      ],
      deck,
    ).map((d) => d.id),
    ["3"],
  );
});

test("daily limit is a whole number, including zero to pause new cards", async () => {
  const { parseDailyLimit } = await import("../src/product/decks");
  for (const [input, result] of [
    ["0", 0],
    ["10000", 10000],
    ["10001", null],
    ["-1", null],
    ["1.5", null],
    ["1e2", null],
    ["", null],
  ] as const)
    assert.equal(parseDailyLimit(input), result);
});
