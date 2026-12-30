import {
  ProductApiFailure,
  type AuthenticatedClient,
} from "../api/authenticated-client";
import { validReviewRetention } from "./preferences";
export type Counters = { new: number; learn: number; due: number };
export type Deck = {
  id: string;
  version: number;
  path: string;
  daily_new_limit: number;
  // Personal stores an explicit target only when the deck overrides the profile.
  request_retention?: number | null;
  typing_hints?: boolean | null;
  counters: Counters;
};
export function isDeck(value: unknown): value is Deck {
  if (!value || typeof value !== "object") return false;
  const d = value as Deck;
  return (
    /^\d+$/.test(d.id) &&
    Number.isInteger(d.version) &&
    d.version > 0 &&
    typeof d.path === "string" &&
    d.path.length > 0 &&
    Number.isInteger(d.daily_new_limit) &&
    d.daily_new_limit >= 0 &&
    d.daily_new_limit <= 10000 &&
    (d.typing_hints == null || typeof d.typing_hints === "boolean") &&
    (d.request_retention == null || validReviewRetention(d.request_retention)) &&
    !!d.counters &&
    ["new", "learn", "due"].every(
      (key) =>
        Number.isSafeInteger(d.counters[key as keyof Counters]) &&
        d.counters[key as keyof Counters] >= 0,
    )
  );
}
type DeckPage = { items: Deck[]; next_cursor: string | null };
function isPage(value: unknown): value is DeckPage {
  const page = value as DeckPage;
  return (
    !!page &&
    typeof page === "object" &&
    Array.isArray(page.items) &&
    page.items.every(isDeck) &&
    (page.next_cursor === null ||
      (typeof page.next_cursor === "string" &&
        page.next_cursor.length > 0 &&
        page.next_cursor.length < 4096))
  );
}
async function fetchDecks(
  api: AuthenticatedClient,
  owner: string,
): Promise<Deck[]> {
  const items: Deck[] = [],
    cursors = new Set<string>(),
    ids = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 100; page++) {
    const result: DeckPage = await api.request(
      owner,
      "/decks?limit=100" +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      isPage,
    );
    for (const item of result.items) {
      if (ids.has(item.id)) throw new ProductApiFailure("INVALID_RESPONSE");
      ids.add(item.id);
      items.push(item);
    }
    if (result.next_cursor === null) return items;
    if (cursors.has(result.next_cursor))
      throw new ProductApiFailure("INVALID_RESPONSE");
    cursors.add(result.next_cursor);
    cursor = result.next_cursor;
  }
  throw new ProductApiFailure("COLLECTION_TOO_LARGE");
}
export async function loadDecks(
  api: AuthenticatedClient,
  owner: string,
  onCached?: (decks: Deck[]) => void,
): Promise<Deck[]> {
  const valid = (v: unknown): v is Deck[] =>
    Array.isArray(v) && v.every(isDeck);
  const epoch = api.cache?.epoch(),
    cached = await api.cache?.get(owner, "deck-tree", valid);
  if (cached) {
    api.cache?.showCached("deck-tree", cached.savedAt);
    onCached?.(cached.value);
  }
  try {
    const items = await fetchDecks(api, owner);
    await api.cache?.put(owner, "deck-tree", items, epoch);
    api.cache?.showFresh("deck-tree");
    return items;
  } catch (error) {
    if (
      error instanceof ProductApiFailure &&
      ["NETWORK", "OFFLINE", "SERVER"].includes(error.code) &&
      cached &&
      api.cache?.isOwner(owner) &&
      epoch === api.cache.epoch()
    )
      return cached.value;
    throw error;
  }
}
export function deckUrl(id: string) {
  if (!/^\d+$/.test(id)) throw new ProductApiFailure("INVALID_REQUEST");
  return "/decks/" + id;
}

export function deckTree(decks: Deck[]) {
  const children = new Map<string, Deck[]>();
  for (const deck of decks) {
    const parent = deck.path.split("::").slice(0, -1).join("::").toLowerCase();
    children.set(parent, [...(children.get(parent) || []), deck]);
  }
  const result: Array<{
    deck: Deck;
    depth: number;
    name: string;
    hasChildren: boolean;
  }> = [];
  function visit(parent: string, depth: number) {
    const list = children.get(parent) || [];
    list.sort(
      (a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id),
    );
    for (const deck of list) {
      const path = deck.path.toLowerCase();
      result.push({
        deck,
        depth,
        name: deck.path.split("::").at(-1)!,
        hasChildren: children.has(path),
      });
      visit(path, depth + 1);
    }
  }
  visit("", 0);
  if (result.length !== decks.length)
    throw new ProductApiFailure("INVALID_RESPONSE");
  return result;
}

export function composeDeckPath(name: string, parentPath = "") {
  const segment = name.trim();
  if (
    !segment ||
    segment.length > 80 ||
    segment.includes("::") ||
    /[\u0000-\u001f]/.test(segment)
  )
    return null;
  const path = parentPath ? parentPath + "::" + segment : segment;
  return path.length <= 512 ? path : null;
}
export function eligibleParents(items: Deck[], current?: Deck) {
  return items.filter(
    (deck) =>
      !current ||
      (deck.id !== current.id &&
        !deck.path.toLowerCase().startsWith(current.path.toLowerCase() + "::")),
  );
}

export function parseDailyLimit(value: string) {
  if (!/^\d{1,5}$/.test(value.trim())) return null;
  const limit = Number(value.trim());
  return limit <= 10000 ? limit : null;
}
