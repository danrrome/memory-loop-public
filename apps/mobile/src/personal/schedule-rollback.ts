import { activeCard, activeDeck } from "./active-cards";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { SqlDriver } from "../cache/store";
import type { Counters } from "../product/decks";
import { dateKey, type Memory } from "./scheduler";

// Both records travel with the collection. Reopening a folder or undoing a
// grade must never allow another rollback for the same study day.
const receiptKey = "personal-schedule-rollback-v1";
const startedKey = "personal-study-start-v1";
const dayMs = 86400000;
const iso = (time: number) => new Date(time).toISOString();
const plusDays = (date: string, days: number) => iso(Date.parse(date) + days * dayMs).slice(0, 10);
type Group = { name: string; before: Counters; after: Counters };
export type RollbackPreview = { status: "ready"; from: string; today: string; days: number; zone: string; groups: Group[]; token: string };
export type RollbackState = RollbackPreview | { status: "started" | "current" | "pending" | "done" | "changed" };
type OldCard = { id: number; deck_id: number; version: number; due: string; memory: string; state: number };
type Update = [id: number, version: number, due: string, memory: string];
type Plan = { preview: RollbackState; updates: Update[] };
const blocked = (status: Exclude<RollbackState["status"], "ready">): Plan => ({ preview: { status }, updates: [] });

async function stored(db: SqlDriver, key: string) {
  return (await db.getFirstAsync<{value: string}>("SELECT value FROM metadata WHERE key=?", key))?.value;
}

// Record entry into a real, nonempty study session once. Fetching a deck's
// counts, opening a preview or preparing a question in advance is not study.
export async function markStudyStarted(db: SqlDriver, day: string) {
  if (await stored(db, startedKey) !== day)
    await db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", startedKey, day);
}

// A calendar day can last 23 or 25 hours. Convert local clock components to
// numbers, add calendar days, then resolve the offset on the target date.
// Cache the formatter and offsets across thousands of cards in one preview.
export function calendarShift(zone: string, days: number) {
  const clock = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const wall = (ms: number) => {
    const p = Object.fromEntries(clock.formatToParts(new Date(ms)).map(v => [v.type, Number(v.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second, new Date(ms).getUTCMilliseconds());
  };
  const offsets = new Map<number, number[]>(), cache = new Map<string, string>();
  return (input: string) => {
    const saved = cache.get(input);
    if (saved) return saved;
    const target = wall(Date.parse(input)) + days * dayMs;
    const midnight = Math.floor(target / dayMs) * dayMs;
    let values = offsets.get(midnight);
    if (!values) {
      values = [...new Set([midnight - dayMs, midnight + dayMs].map(t => wall(t) - t))].sort((a,b) => b - a);
      offsets.set(midnight, values);
    }
    // Pick the earlier occurrence in autumn. In a spring gap keep the
    // minutes and advance by the gap. Reject an entirely missing date.
    const candidates = values.map(offset => target - offset);
    const instant = candidates.find(t => wall(t) === target) ?? candidates.find(t => wall(t) > target);
    if (instant === undefined || Math.floor(wall(instant) / dayMs) * dayMs !== midnight) throw Error("ROLLBACK_DATE");
    const result = iso(instant);
    cache.set(input, result);
    return result;
  };
}

function moved(row: OldCard, move: (s: string) => string, at: string): Update {
  const m = JSON.parse(row.memory) as Memory;
  if (m.state !== row.state || ![1,2,3].includes(m.state) || m.due !== row.due || !m.last_review ||
      !(Date.parse(m.due) > Date.parse(m.last_review))) throw Error("ROLLBACK_INVALID_CARD");
  const last = move(m.last_review);
  // Minute steps are timers, even across a clock change. Multi-day reviews
  // keep the original local time. Never invent an answer in the future.
  const due = m.scheduled_days === 0
    ? iso(Date.parse(last) + Date.parse(m.due) - Date.parse(m.last_review)) : move(m.due);
  if (last > at || due <= last) throw Error("ROLLBACK_DATE");
  return [row.id, row.version, due, JSON.stringify({ ...m, last_review: last, due })];
}

export async function planRollback(db: SqlDriver, now: Date, zone: string, pending: () => Promise<boolean>): Promise<Plan> {
  if (await pending()) return blocked("pending");
  const today = dateKey(now, zone), at = now.toISOString();
  const last = await db.getFirstAsync<{day: string | null; at: string | null}>("SELECT max(day) day,max(at) at FROM events");
  // Consider both the recorded study day and the profile's current zone.
  const answered = [last?.day, last?.at && dateKey(new Date(last.at), zone)].filter(Boolean).sort().at(-1);
  if ((await stored(db, startedKey) ?? "") >= today || (answered && answered >= today)) return blocked("started");
  const previous = JSON.parse(await stored(db, receiptKey) ?? "null") as {today: string} | null;
  if (previous && previous.today >= today) return blocked("done");
  const rows = await db.getAllAsync<OldCard>(
    "SELECT c.id,c.version,c.state,c.due,c.memory,n.deck_id FROM cards c JOIN notes n ON n.id=c.note_id WHERE "+activeCard+" AND c.state<>0 ORDER BY c.id");
  if (!rows.length) return blocked("current");
  // Earlier manual schedule moves left the actual history intact. Do not
  // count that gap twice. A collection with no history uses its last
  // known scheduler day as the day of study.
  const latest = rows.reduce((max, row) => Math.max(max, Date.parse(JSON.parse(row.memory).last_review)), -Infinity);
  const effective = dateKey(new Date(latest), zone);
  const from = [plusDays(answered || effective, 1), effective, previous?.today ?? ""].sort().at(-1)!;
  const days = (Date.parse(today) - Date.parse(from)) / dayMs;
  if (days <= 0) return blocked("current");
  if (!Number.isSafeInteger(days)) throw Error("ROLLBACK_DATE");
  const move = calendarShift(zone, days);
  const updates = rows.map(row => moved(row, move, at));

  // Today's confirmed answer count is zero. Apply each deck's own new
  // limit, then group by the first path segment, just like the deck list.
  const decks = await db.getAllAsync<{id:number; path:string; fresh:number}>(
    // Aggregate once. Joining all new cards separately for every note is
    // quadratic on SQLite versions that prefer the state/due index.
    "WITH fresh AS (SELECT n.deck_id,count(*) n FROM cards c JOIN notes n ON n.id=c.note_id " +
    "WHERE "+activeCard+" AND c.state=0 AND c.due<=? GROUP BY n.deck_id) " +
    "SELECT d.id,d.path,min(d.daily_new_limit,coalesce(f.n,0)) fresh FROM decks d " +
    "LEFT JOIN fresh f ON f.deck_id=d.id WHERE "+activeDeck+" ORDER BY d.path COLLATE NOCASE", at);
  const groups = new Map<string, Group>(), byDeck = new Map<number, Group>();
  const zero = () => ({ due: 0, learn: 0, new: 0 });
  for (const deck of decks) {
    const name = deck.path.split("::")[0], k = name.toLowerCase();
    const group = groups.get(k) ?? { name, before: zero(), after: zero() };
    group.before.new += deck.fresh;
    group.after.new += deck.fresh;
    groups.set(k, group);
    byDeck.set(deck.id, group);
  }
  rows.forEach((row, i) => {
    const group = byDeck.get(row.deck_id)!, stage = row.state === 2 ? "due" : "learn";
    if (row.due <= at) group.before[stage]++;
    if (updates[i][2] <= at) group.after[stage]++;
  });
  const preview = { from, today, days, zone, groups: [...groups.values()] };
  // Bind confirmation to the displayed counts, exact card versions and
  // destinations. Only the digest and preview leave the collection queue.
  const token = bytesToHex(sha256(utf8ToBytes(JSON.stringify([preview, updates]))));
  return { preview: { status: "ready", ...preview, token }, updates };
}

// The caller serializes this with grading. Each batch is part of the same
// transaction. Missing rows, stale versions or a failed receipt abort it all.
export async function applyRollback(db: SqlDriver, clock: () => Date, zone: string, token: string,
  pending: () => Promise<boolean>): Promise<RollbackState> {
  const { preview, updates } = await planRollback(db, clock(), zone, pending);
  if (preview.status !== "ready") return preview;
  if (preview.token !== token) return { status: "changed" };
  for (let i = 0; i < updates.length; i += 100) {
    const batch = updates.slice(i, i + 100);
    await db.runAsync(
      "UPDATE cards SET due=json_extract(x.value,'$[2]'),memory=json_extract(x.value,'$[3]'),version=version+1 " +
      "FROM json_each(?) x WHERE cards.id=json_extract(x.value,'$[0]') AND cards.version=json_extract(x.value,'$[1]')",
      JSON.stringify(batch));
    if ((await db.getFirstAsync<{n:number}>("SELECT changes() n"))?.n !== batch.length) throw Error("ROLLBACK_STALE");
  }
  if (await pending() || dateKey(clock(), zone) !== preview.today) throw Error("ROLLBACK_STALE");
  await db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", receiptKey,
    JSON.stringify({ from: preview.from, today: preview.today, zone, token }));
  return { status: "done" };
}
