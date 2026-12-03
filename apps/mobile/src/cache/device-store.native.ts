import { clearMediaResources } from "../cards/media-resource";
import { Directory, Paths } from "expo-file-system";
import {
  openDatabaseAsync,
  deleteDatabaseAsync,
  type SQLiteDatabase,
} from "expo-sqlite";
import { SqliteCacheStore, type SqlDriver, type SqlValue } from "./store";
export function createCacheStore() {
  const directory = new Directory(Paths.cache, "memory-loop-cache");
  const startup = clearMediaResources().then(
    () => true,
    () => false,
  );
  let connection: Promise<SQLiteDatabase> | null = null;
  const db = () =>
    (connection ||= (async () => {
      if (!(await startup)) throw Error("Could not clear playback cache");
      directory.create({ idempotent: true, intermediates: true });
      return openDatabaseAsync("display.db", {}, directory.uri);
    })());
  const driver: SqlDriver = {
    execAsync: async (s) => {
      await (await db()).execAsync(s);
    },
    runAsync: async (s, ...a) => (await db()).runAsync(s, ...a),
    getFirstAsync: async <T>(s: string, ...a: SqlValue[]) =>
      (await db()).getFirstAsync<T>(s, ...a),
    getAllAsync: async <T>(s: string, ...a: SqlValue[]) =>
      (await db()).getAllAsync<T>(s, ...a),
  };
  return new SqliteCacheStore(driver, async () => {
    const previous = connection;
    connection = null;
    try {
      if (previous) await (await previous).closeAsync();
    } finally {
      try {
        await deleteDatabaseAsync("display.db", directory.uri);
      } finally {
        await clearMediaResources();
      }
    }
  });
}
