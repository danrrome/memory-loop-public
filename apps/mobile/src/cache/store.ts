// Display data only: credentials and review queues never belong in this database.
export type CacheEntry = {
  key: string;
  kind: "json" | "media";
  format: number;
  text: string | null;
  bytes: Uint8Array | null;
  mime: string | null;
  saved: number;
  touched: number;
  size: number;
};
export interface CacheStore {
  get(scope: string, key: string): Promise<CacheEntry | null>;
  put(scope: string, entry: CacheEntry): Promise<void>;
  clear(scope?: string, keepProfile?: boolean, keepMedia?: boolean): Promise<void>;
  retain(scope: string): Promise<void>;
  destroy(): Promise<void>;
}
export const JSON_LIMIT = 16 * 1024 * 1024,
  MEDIA_LIMIT = 64 * 1024 * 1024,
  ENTRY_LIMIT = 300;
export type SqlValue = string | number | null | Uint8Array;
export interface SqlDriver {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...values: SqlValue[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...values: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...values: SqlValue[]): Promise<T[]>;
}
// The dedicated connection and queue prevent unrelated operations joining a transaction.
export class SqliteCacheStore implements CacheStore {
  private queue: Promise<unknown> = Promise.resolve();
  private ready = false;
  constructor(
    private db: SqlDriver,
    private erase?: () => Promise<void>,
  ) {}
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }
  private async init() {
    if (this.ready) return;
    const version = await this.db.getFirstAsync<{ user_version: number }>(
      "PRAGMA user_version",
    );
    if (version && version.user_version > 1) throw Error("CACHE_SCHEMA_NEWER");
    await this.db
      .execAsync(`PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=2500;
  BEGIN IMMEDIATE;
  CREATE TABLE IF NOT EXISTS cache_entries (scope TEXT NOT NULL,key TEXT NOT NULL,kind TEXT NOT NULL,format INTEGER NOT NULL,text TEXT,bytes BLOB,mime TEXT,saved INTEGER NOT NULL,touched INTEGER NOT NULL,size INTEGER NOT NULL,PRIMARY KEY(scope,key));
  PRAGMA user_version=1; COMMIT;`);
    this.ready = true;
  }
  get(scope: string, key: string) {
    return this.serial(async () => {
      await this.init();
      const entry = await this.db.getFirstAsync<CacheEntry>(
        "SELECT * FROM cache_entries WHERE scope=? AND key=?",
        scope,
        key,
      );
      if (entry)
        await this.db.runAsync(
          "UPDATE cache_entries SET touched=? WHERE scope=? AND key=?",
          Date.now(),
          scope,
          key,
        );
      return entry;
    });
  }
  put(scope: string, e: CacheEntry) {
    return this.serial(async () => {
      await this.init();
      const limit = e.kind === "json" ? JSON_LIMIT : MEDIA_LIMIT;
      if (e.size > limit) return;
      await this.db.execAsync("BEGIN IMMEDIATE");
      try {
        await this.db.runAsync(
          "INSERT OR REPLACE INTO cache_entries VALUES (?,?,?,?,?,?,?,?,?,?)",
          scope,
          e.key,
          e.kind,
          e.format,
          e.text,
          e.bytes,
          e.mime,
          e.saved,
          e.touched,
          e.size,
        );
        const rows = await this.db.getAllAsync<{ key: string; size: number }>(
          "SELECT key,size FROM cache_entries WHERE scope=? AND kind=? ORDER BY touched DESC,key DESC",
          scope,
          e.kind,
        );
        let total = 0;
        for (let i = 0; i < rows.length; i++) {
          total += rows[i].size;
          if (total > limit || i >= ENTRY_LIMIT)
            await this.db.runAsync(
              "DELETE FROM cache_entries WHERE scope=? AND key=?",
              scope,
              rows[i].key,
            );
        }
        await this.db.execAsync("COMMIT");
      } catch (error) {
        await this.db.execAsync("ROLLBACK");
        throw error;
      }
    });
  }
  clear(scope?: string, keepProfile = false, keepMedia = false) {
    return this.serial(async () => {
      await this.init();
      if (scope)
        await this.db.runAsync(
          "DELETE FROM cache_entries WHERE scope=?" +
            (keepProfile ? " AND key<>'/me'" : "") +
            (keepMedia ? " AND kind<>'media'" : ""),
          scope,
        );
      else await this.db.runAsync("DELETE FROM cache_entries");
      if (!keepMedia) await this.db.execAsync("PRAGMA wal_checkpoint(TRUNCATE)");
    });
  }
  retain(scope: string) {
    return this.serial(async () => {
      await this.init();
      await this.db.runAsync("DELETE FROM cache_entries WHERE scope<>?", scope);
    });
  }
  destroy() {
    return this.serial(async () => {
      if (this.erase) await this.erase();
      else
        await this.db.execAsync(
          "DROP TABLE IF EXISTS cache_entries; PRAGMA user_version=0; PRAGMA wal_checkpoint(TRUNCATE)",
        );
      this.ready = false;
    });
  }
}
export class MemoryCacheStore implements CacheStore {
  private rows = new Map<string, Map<string, CacheEntry>>();
  async get(scope: string, key: string) {
    const e = this.rows.get(scope)?.get(key);
    if (e) e.touched = Date.now();
    return e || null;
  }
  async put(scope: string, entry: CacheEntry) {
    const rows = this.rows.get(scope) || new Map<string, CacheEntry>();
    this.rows.set(scope, rows);
    rows.set(entry.key, entry);
    const sorted = [...rows.values()]
      .filter((e) => e.kind === entry.kind)
      .sort((a, b) => b.touched - a.touched);
    let total = 0;
    sorted.forEach((e, i) => {
      total += e.size;
      if (
        total > (e.kind === "json" ? JSON_LIMIT : MEDIA_LIMIT) ||
        i >= ENTRY_LIMIT
      )
        rows.delete(e.key);
    });
  }
  async clear(scope?: string, keepProfile = false, keepMedia = false) {
    if (!scope) this.rows.clear();
    else if (!keepProfile && !keepMedia) this.rows.delete(scope);
    else
      for (const key of this.rows.get(scope)?.keys() || [])
        if ((!keepProfile || key !== "/me") && (!keepMedia || this.rows.get(scope)?.get(key)?.kind !== "media")) this.rows.get(scope)?.delete(key);
  }
  async retain(scope: string) {
    for (const key of this.rows.keys())
      if (key !== scope) this.rows.delete(key);
  }
  async destroy() {
    this.rows.clear();
  }
}
