import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  SqliteCacheStore,
  type SqlDriver,
  type SqlValue,
} from "../src/cache/store";
import { OwnerCache } from "../src/cache/owner-cache";
function fixture(path = ":memory:") {
  const db = new DatabaseSync(path);
  const driver: SqlDriver = {
    execAsync: async (s) => {
      db.exec(s);
    },
    runAsync: async (s, ...a) => db.prepare(s).run(...a),
    getFirstAsync: async <T>(s: string, ...a: SqlValue[]) =>
      (db.prepare(s).get(...a) as T) || null,
    getAllAsync: async <T>(s: string, ...a: SqlValue[]) =>
      db.prepare(s).all(...a) as T[],
  };
  return { db, store: new SqliteCacheStore(driver) };
}
const valid = (v: unknown): v is { word: string } =>
  !!v && typeof (v as { word?: unknown }).word === "string";
test("SQLite schema, restart and account/environment isolation", async () => {
  const { db, store } = fixture();
  const a = new OwnerCache(store, "api-one");
  await a.activate("a");
  await a.put("a", "/notes/1", { word: "hello" });
  const restarted = new OwnerCache(store, "api-one");
  await restarted.activate("a");
  assert.equal(
    (await restarted.get("a", "/notes/1", valid))?.value.word,
    "hello",
  );
  await restarted.activate("b");
  assert.equal(await restarted.get("a", "/notes/1", valid), null);
  assert.equal(await restarted.get("b", "/notes/1", valid), null);
  await restarted.put("b", "/notes/1", { word: "other" });
  const other = new OwnerCache(store, "api-two");
  await other.activate("b");
  assert.equal(await other.get("b", "/notes/1", valid), null);
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 1);
  db.close();
});
test("late responses cannot repopulate cache after logout", async () => {
  const { db, store } = fixture();
  const cache = new OwnerCache(store, "api");
  await cache.activate("a");
  const epoch = cache.epoch();
  await cache.clear();
  await cache.activate("a");
  await cache.put("a", "/notes/1", { word: "late" }, epoch);
  assert.equal(await cache.get("a", "/notes/1", valid), null);
  db.close();
});
test("future schema fails closed without breaking online data", async () => {
  const { db, store } = fixture();
  db.exec("PRAGMA user_version=999");
  const cache = new OwnerCache(store, "api");
  await cache.activate("a");
  await cache.put("a", "key", { word: "hello" });
  assert.equal(await cache.get("a", "key", valid), null);
  assert.ok(cache.warning);
  db.close();
});
test("a full SQLite disk disables cache writes without rejecting a confirmed response", async () => {
  const { db, store } = fixture();
  const cache = new OwnerCache(store, "api");
  await cache.activate("a");
  await cache.put("a", "/notes/old", { word: "old" });
  const pages = Number(db.prepare("PRAGMA page_count").get()?.page_count);
  db.exec("PRAGMA max_page_count=" + pages);
  await cache.put("a", "/notes/large", { word: "x".repeat(1024 * 1024) });
  assert.ok(cache.warning);
  assert.equal(await cache.get("a", "/notes/large", valid), null);
  assert.equal(
    db.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
  db.close();
});
test("SQLite LRU limits real image bytes and rejects oversized media", async () => {
  const { db, store } = fixture();
  const cache = new OwnerCache(store, "api");
  await cache.activate("a");
  const bytes = new Uint8Array(8 * 1024 * 1024);
  bytes[0] = 137;
  for (let i = 0; i < 9; i++)
    await cache.putMedia("a", "image-" + i, "image/png", bytes);
  const total = Number(
    db
      .prepare("SELECT sum(size) AS n FROM cache_entries WHERE kind='media'")
      .get()?.n,
  );
  assert.ok(total <= 64 * 1024 * 1024);
  assert.equal(await cache.media("a", "image-0", "image/png"), null);
  assert.equal(
    (await cache.media("a", "image-8", "image/png"))?.value.length,
    bytes.length,
  );
  await cache.putMedia(
    "a",
    "oversized",
    "image/png",
    new Uint8Array(bytes.length + 1),
  );
  assert.equal(await cache.media("a", "oversized", "image/png"), null);
  db.close();
});
test("malformed cached JSON is never presented and reading does not refresh its timestamp", async () => {
  const { db, store } = fixture();
  const cache = new OwnerCache(store, "api");
  await cache.activate("a");
  await cache.put("a", "/notes/1", { word: "kept" });
  const first = await cache.get("a", "/notes/1", valid);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(
    (await cache.get("a", "/notes/1", valid))?.savedAt,
    first?.savedAt,
  );
  db.prepare("UPDATE cache_entries SET text=?").run("{broken");
  assert.equal(await cache.get("a", "/notes/1", valid), null);
  assert.ok(cache.warning);
  db.close();
});
test("logout fails honestly when storage and its deletion both fail", async () => {
  const { MemoryCacheStore } = await import("../src/cache/store");
  class BrokenStore extends MemoryCacheStore {
    async clear() {
      throw Error("disk");
    }
    async destroy() {
      throw Error("permission");
    }
  }
  const cache = new OwnerCache(new BrokenStore(), "api");
  await cache.activate("a");
  assert.equal(await cache.clear(), false);
  assert.equal(cache.isOwner("a"), false);
  assert.ok(cache.warning);
});

test("native-equivalent database survives a real close and reopen, then clears across restarts", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises"),
    { tmpdir } = await import("node:os"),
    { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "ml-display-cache-")),
    path = join(dir, "display.db");
  try {
    let f = fixture(path);
    let cache = new OwnerCache(f.store, "api");
    await cache.activate("a");
    await cache.put("a", "/notes/1", { word: "restart" });
    f.db.close();
    f = fixture(path);
    cache = new OwnerCache(f.store, "api");
    await cache.activate("a");
    assert.equal(
      (await cache.get("a", "/notes/1", valid))?.value.word,
      "restart",
    );
    await cache.clear();
    f.db.close();
    f = fixture(path);
    cache = new OwnerCache(f.store, "api");
    await cache.activate("a");
    assert.equal(await cache.get("a", "/notes/1", valid), null);
    f.db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('review invalidation preserves media bytes while refreshing JSON; logout still erases everything',async()=>{
 const{db,store}=fixture();const cache=new OwnerCache(store,'api');await cache.activate('a');
 await cache.put('a','/me',{word:'profile'});await cache.put('a','/decks',{word:'stale counts'});
 const bytes=new Uint8Array(4*1024*1024);bytes[0]=137;
 await cache.putMedia('a','122d685c-7e2a-4536-8a15-523ef311239a','image/png',bytes);
 await cache.invalidate('a',true);
 assert.equal(await cache.get('a','/decks',valid),null);assert.equal((await cache.get('a','/me',valid))?.value.word,'profile');
 assert.deepEqual((await cache.media('a','122d685c-7e2a-4536-8a15-523ef311239a','image/png'))?.value,bytes);
 await cache.clear();assert.equal(Number(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='cache_entries'").get()?.n),0);db.close();
});
