import { NativeModules } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { StorageAccessFramework as saf } from "expo-file-system/legacy";
import { openDatabaseAsync, backupDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import * as Crypto from "expo-crypto";
import type { SqlValue } from "../cache/store";
import { PersonalDirectoryIndex, type DirectoryEntry } from "./directory-index";
import { recordPersonalTiming } from "./timings";
import { initializeLocalSchema, type LocalMedia } from "./collection";
import { JournaledDriver, PersonalJournal, type ChangeDatabase, type LibraryFiles,
  type LibraryBlob, type LibraryCursor, type LibraryHeader } from "./durability";

type Digest = { sha256: string; bytes: number };
type NativeStorage = {
  list(uri: string, kind: Kind): Promise<DirectoryEntry[]>;
  readMetadata(uri: string): Promise<string>;
  hash(uri: string): Promise<Digest>;
  copy(from: string, to: string): Promise<Digest>;
  readCopy(from: string, to: string): Promise<Digest>;
  publish(uri: string, name: string): Promise<Digest & { uri: string }>;
  lock(uri: string): Promise<boolean>;
  unlock(uri: string): Promise<boolean>;
  remove(uri: string): Promise<boolean>;
};
type MediaRow = { id: string; mime: string; file_name: string | null; sha256: string | null; byte_size: number | null };
type Kind = "root" | "commits" | "snapshots" | "media";
export type StorageProgress = (stage: "opening" | "media", done?: number, total?: number) => void;
const root = new Directory(Paths.document, "MemoryLoop");
const cache = new Directory(Paths.cache, "MemoryLoopLibrary");
const selection = new File(root, "library-folder.json");
// This disposable private cache contains document IDs, not card data or keys.
// A partial write is harmless: the next open rebuilds it from the provider.
const mediaIndexFile = new File(root, "media-directory-index.json");
const publicTables = ["metadata", "decks", "notes", "cards", "events", "receipts", "media"];
let connection: Promise<SQLiteDatabase> | undefined;
let ready: { driver: JournaledDriver; media: LocalMedia; folder: string } | undefined;
let preparing: Promise<boolean> | undefined;
function native(): NativeStorage {
  const module = NativeModules.PersonalStorage as NativeStorage | undefined;
  if (!module?.copy || !module?.readCopy || !module?.publish || !module?.lock || !module?.list) throw Error("PERSONAL_NATIVE_STORAGE_REQUIRED");
  return module;
}
const basename = (uri: string) => decodeURIComponent(uri.slice(uri.lastIndexOf("/") + 1)).split("/").at(-1)!;
const allowedName = (name: string) => /^[A-Za-z0-9_.-]{1,240}$/.test(name) && !name.startsWith(".");
const same = (actual: Digest, expected: Digest) => actual.bytes === expected.bytes && actual.sha256 === expected.sha256;
async function database() {
  // Directory creation is initialization, not part of every SQL query. Avoid
  // crossing the filesystem bridge twice for each scheduling/receipt read.
  if (!connection) {
    root.create({ intermediates: true, idempotent: true }); cache.create({ intermediates: true, idempotent: true });
    connection = openDatabaseAsync("personal.sqlite", { useNewConnection: true }, root.uri);
  }
  return connection;
}
const raw: ChangeDatabase = {
  execAsync: async sql => (await database()).execAsync(sql),
  runAsync: async (sql, ...values) => (await database()).runAsync(sql, ...values),
  getFirstAsync: async <T>(sql: string, ...values: SqlValue[]) => (await database()).getFirstAsync<T>(sql, ...values),
  getAllAsync: async <T>(sql: string, ...values: SqlValue[]) => (await database()).getAllAsync<T>(sql, ...values),
  async createSession() {
    const session = await (await database()).createSessionAsync();
    for (const table of publicTables) await session.attachAsync(table);
    return { capture: () => session.createChangesetAsync(), close: () => session.closeAsync() };
  },
  async applyChangeset(bytes) {
    const session = await (await database()).createSessionAsync();
    try { await session.applyChangesetAsync(bytes); } finally { await session.closeAsync(); }
  },
  async cursor() {
    const row = await raw.getFirstAsync<{ value: string }>("SELECT value FROM _library_private WHERE key='state'");
    return row ? JSON.parse(row.value) as LibraryCursor : null;
  },
  async setCursor(value) { await raw.runAsync("INSERT OR REPLACE INTO _library_private(key,value) VALUES('state',?)", JSON.stringify(value)); },
  async hasNotes() { return !!await raw.getFirstAsync("SELECT id FROM notes LIMIT 1"); },
};

async function validateDatabase(db: Pick<SQLiteDatabase, "getFirstAsync" | "getAllAsync">) {
  const application = await db.getFirstAsync<{ application_id: number }>("PRAGMA application_id");
  const version = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  if (application?.application_id !== 0x4d4c5031 || version?.user_version !== 2) throw Error("PERSONAL_LIBRARY_FORMAT_UNSUPPORTED");
  const schema = await db.getAllAsync<{ type: string; name: string }>("SELECT type,name FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'");
  for (const item of schema) {
    if (item.type === "table" && [...publicTables, "_library_private"].includes(item.name)) continue;
    if (item.type === "index" && ["cards_due", "notes_deck", "events_day"].includes(item.name)) continue;
    throw Error("PERSONAL_UNEXPECTED_DATABASE_SCHEMA");
  }
  const check = await db.getFirstAsync<Record<string, string>>("PRAGMA quick_check");
  if (!check || Object.values(check)[0] !== "ok" || (await db.getAllAsync("PRAGMA foreign_key_check")).length) throw Error("PERSONAL_LIBRARY_DAMAGED");
  const bad = await db.getFirstAsync<{ n: number }>(`SELECT count(*) n FROM notes n,json_each(n.media) r LEFT JOIN media m ON m.id=json_extract(r.value,'$.id') WHERE m.id IS NULL`);
  if (bad?.n) throw Error("PERSONAL_MEDIA_LINK_MISSING");
}

/** SAF grants access to a local folder outside app-specific storage. Every
 * published file is first copied, fsynced and hashed under a pending name,
 * then renamed. No partly written journal entry is visible as a commit. */
class AndroidLibraryFiles implements LibraryFiles {
  private directories = new Map<Kind, string>();
  private entries = new Map<Kind, Map<string, string>>();
  private pendingEntries = new Map<Kind, Promise<Map<string, string>>>();
  private mediaIndex: PersonalDirectoryIndex | undefined;
  private lease: string | undefined;
  constructor(private folder: string, private progress?: StorageProgress) { this.directories.set("root", folder); }
  uuid() { return Crypto.randomUUID(); }
  hashText(text: string) { return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text); }
  async initialize() {
    if (!this.folder.startsWith("content://com.android.externalstorage.documents/tree/")) throw Error("PERSONAL_LOCAL_FOLDER_REQUIRED");
    const rootEntries = await this.map("root");
    if (!rootEntries.has("library.json") && [...rootEntries.keys()].some(name => !["writer.lock", "media", "commits", "snapshots"].includes(name) && !name.startsWith("pending-"))) throw Error("PERSONAL_FOLDER_NOT_EMPTY");
    if (!rootEntries.has("writer.lock")) await this.putText("root", "writer.lock", "");
    this.lease = (await this.map("root")).get("writer.lock")!;
    await native().lock(this.lease);
    for (const kind of ["media", "commits", "snapshots"] as const) {
      let uri = (await this.map("root")).get(kind);
      if (!uri) { uri = await saf.makeDirectoryAsync(this.folder, kind); rootEntries.set(kind, uri); }
      this.directories.set(kind, uri);
    }
    this.mediaIndex = new PersonalDirectoryIndex(this.directories.get("media")!, {
      list: () => native().list(this.directories.get("media")!, "media"),
      readCache: async () => !mediaIndexFile.exists || mediaIndexFile.size > 32 * 1024 * 1024
        ? null : JSON.parse(await mediaIndexFile.text()) as unknown,
      writeCache: async value => { mediaIndexFile.create({ overwrite: true }); mediaIndexFile.write(JSON.stringify(value)); },
    });
  }
  async close() { if (this.lease) await native().unlock(this.lease); }
  async primeMediaIndex() {
    const started = performance.now();
    await this.mediaIndex?.primeCached();
    recordPersonalTiming("media_prime", performance.now() - started);
  }
  private async map(kind: Kind) {
    if (kind === "media" && this.mediaIndex) return this.mediaIndex.entries();
    let result = this.entries.get(kind);
    if (!result) {
      const directory = this.directories.get(kind); if (!directory) throw Error("PERSONAL_FOLDER_UNAVAILABLE");
      let pending = this.pendingEntries.get(kind);
      if (!pending) {
        pending = native().list(directory, kind).then(rows => {
          const entries = new Map<string, string>();
          for (const { name, uri } of rows) {
            if (entries.has(name)) throw Error("PERSONAL_DUPLICATE_FILE_NAME"); entries.set(name, uri);
          }
          return entries;
        });
        this.pendingEntries.set(kind, pending);
      }
      try { result = await pending; } finally { this.pendingEntries.delete(kind); }
      this.entries.set(kind, result);
    }
    return result;
  }
  private temporary(extension: string) {
    cache.create({ intermediates: true, idempotent: true });
    return new File(cache, this.uuid() + extension);
  }
  private async uri(kind: Kind, name: string) {
    if (!allowedName(name)) throw Error("PERSONAL_UNSAFE_FILE_NAME");
    const result = kind === "media" && this.mediaIndex ? await this.mediaIndex.find(name) : (await this.map(kind)).get(name);
    if (!result) throw Error("PERSONAL_FILE_MISSING"); return result;
  }
  private async putFile(kind: Kind, name: string, source: File): Promise<LibraryBlob> {
    if (!allowedName(name)) throw Error("PERSONAL_UNSAFE_FILE_NAME");
    const entries = await this.map(kind);
    if (entries.has(name)) throw Error("PERSONAL_IMMUTABLE_FILE_EXISTS");
    const expected = await native().hash(source.uri);
    const temporary = await saf.createFileAsync(this.directories.get(kind)!, "pending-" + this.uuid(), "application/octet-stream");
    entries.set(basename(temporary), temporary);
    try {
      if (!same(await native().copy(source.uri, temporary), expected)) throw Error("PERSONAL_FILE_HASH_MISMATCH");
      const published = await native().publish(temporary, name);
      if (basename(published.uri) !== name || !same(published, expected)) throw Error("PERSONAL_FILE_HASH_MISMATCH");
      entries.delete(basename(temporary)); entries.set(name, published.uri);
      if (kind === "media") await this.mediaIndex?.persist();
      return { name, ...expected };
    } catch (error) {
      if (kind === "media") this.mediaIndex?.invalidate(); else this.entries.delete(kind);
      throw error;
    }
  }
  private async putText(kind: Kind, name: string, text: string) {
    const file = this.temporary(".json"); file.create(); file.write(text);
    try { await this.putFile(kind, name, file); } finally { file.delete(); }
  }
  private async json(kind: Kind, name: string) {
    return JSON.parse(await native().readMetadata(await this.uri(kind,name))) as unknown;
  }
  async header() { return (await this.map("root")).has("library.json") ? await this.json("root", "library.json") as LibraryHeader : null; }
  async createHeader(header: LibraryHeader) { await this.putText("root", "library.json", JSON.stringify(header)); }
  async list(kind: "commits" | "snapshots") { return [...(await this.map(kind)).keys()]; }
  readJson(kind: "commits" | "snapshots", name: string) { return this.json(kind, name); }
  async publishJson(kind: "commits" | "snapshots", name: string, value: unknown) { await this.putText(kind, name, JSON.stringify(value)); }
  async publishChanges(name: string, bytes: Uint8Array) {
    const file = this.temporary(".bin"); file.create(); file.write(bytes);
    try { return await this.putFile("commits", name, file); } finally { file.delete(); }
  }
  // Replaying a change still verifies the actual bytes it applies.
  // During the integrity scan we only need the size and digest.
  async verifyChanges(blob:LibraryBlob) {
    if(blob.bytes>16*1024*1024)throw Error("PERSONAL_CHANGESET_TOO_LARGE");
    if(!same(await native().hash(await this.uri("commits",blob.name)),blob))
      throw Error("PERSONAL_FILE_HASH_MISMATCH");
  }
  async readChanges(blob: LibraryBlob) {
    if (blob.bytes > 16 * 1024 * 1024) throw Error("PERSONAL_CHANGESET_TOO_LARGE");
    const file = this.temporary(".bin");
    try {
      if (!same(await native().readCopy(await this.uri("commits", blob.name), file.uri), blob)) throw Error("PERSONAL_FILE_HASH_MISMATCH");
      return await file.bytes();
    } finally { if (file.exists) file.delete(); }
  }
  async saveDatabase(name: string) {
    const file = this.temporary(".sqlite");
    const copy = await openDatabaseAsync(basename(file.uri), { useNewConnection: true }, cache.uri);
    try {
      await backupDatabaseAsync({ sourceDatabase: await database(), destDatabase: copy });
      await copy.execAsync("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;");
      await validateDatabase(copy);
    } finally { await copy.closeAsync(); }
    try { return await this.putFile("snapshots", name, file); } finally { if (file.exists) file.delete(); }
  }
  async verifyDatabase(blob: LibraryBlob) {
    if (blob.bytes > 512 * 1024 * 1024) throw Error("PERSONAL_DATABASE_TOO_LARGE");
    return same(await native().hash(await this.uri("snapshots", blob.name)), blob);
  }
  async restoreDatabase(blob: LibraryBlob) {
    const file = this.temporary(".sqlite"); let source: SQLiteDatabase | undefined;
    try {
      if (!same(await native().copy(await this.uri("snapshots", blob.name), file.uri), blob)) throw Error("PERSONAL_FILE_HASH_MISMATCH");
      source = await openDatabaseAsync(basename(file.uri), { useNewConnection: true }, cache.uri);
      await validateDatabase(source);
      await backupDatabaseAsync({ sourceDatabase: source, destDatabase: await database() });
      await (await database()).execAsync("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
    } finally { await source?.closeAsync(); if (file.exists) file.delete(); }
  }
  async remove(kind: "commits" | "snapshots", names: string[]) {
    const entries = await this.map(kind);
    for (const name of names) {
      const uri = entries.get(name); if (!uri) continue;
      if (!allowedName(name)) throw Error("PERSONAL_UNSAFE_FILE_NAME");
      await native().remove(uri); entries.delete(name);
    }
  }
  private async mediaInfo(id: string, source: File) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("PERSONAL_UNSAFE_MEDIA_ID");
    const name = id + ".bin", existing = await this.mediaIndex!.find(name);
    let info: Digest;
    if (existing) {
      info = await native().hash(existing);
      if (!same(info, await native().hash(source.uri))) throw Error("PERSONAL_MEDIA_ID_CONFLICT");
    } else info = await this.putFile("media", name, source);
    return { file_name: name, sha256: info.sha256, byte_size: info.bytes };
  }
  async migratePrivateMedia() {
    const rows = await raw.getAllAsync<MediaRow>("SELECT * FROM media ORDER BY id");
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (i % 25 === 0) this.progress?.("media", i, rows.length);
      if (row.file_name && row.sha256 && row.byte_size !== null) {
        const existing = (await this.map("media")).get(row.file_name);
        if (existing && same(await native().hash(existing), { sha256: row.sha256, bytes: row.byte_size })) continue;
      }
      const old = new File(root, "media", row.id);
      if (!old.exists) throw Error("PERSONAL_FILE_MISSING");
      const info = await this.mediaInfo(row.id, old);
      await raw.runAsync("UPDATE media SET file_name=?,sha256=?,byte_size=? WHERE id=?", info.file_name, info.sha256, info.byte_size, row.id);
    }
  }
  async verifyMedia() {
    const rows = await raw.getAllAsync<MediaRow>("SELECT * FROM media ORDER BY id");
    for (let i = 0; i < rows.length; i++) {
      if (i % 25 === 0) this.progress?.("media", i, rows.length);
      const row = rows[i];
      if (row.file_name !== row.id + ".bin" || !row.sha256 || row.byte_size === null || !same(await native().hash(await this.uri("media", row.file_name)), { sha256: row.sha256, bytes: row.byte_size }))
        throw Error("PERSONAL_MEDIA_FILE_DAMAGED");
    }
    this.progress?.("media", rows.length, rows.length);
    await validateDatabase(await database());
  }
  media(): LocalMedia {
    return {
      write: async (id, bytes, mime) => {
        if (mime.startsWith("image/") && bytes.length>100000) throw Error("PERSONAL_IMAGE_LIMIT");
        const file = this.temporary(".bin"); file.create(); file.write(bytes);
        try { return await this.mediaInfo(id, file); } finally { file.delete(); }
      },
      read: async id => {
        const started = performance.now();
        const row = await raw.getFirstAsync<MediaRow>("SELECT * FROM media WHERE id=?", id);
        if (!row?.file_name || !row.sha256 || row.byte_size === null || row.byte_size > 64 * 1024 * 1024) throw Error("PERSONAL_FILE_MISSING");
        const file = this.temporary(".bin");
        try {
          const lookupStarted = performance.now(), uri = await this.uri("media", row.file_name);
          recordPersonalTiming("media_lookup", performance.now() - lookupStarted);
          if (!same(await native().readCopy(uri, file.uri), { sha256: row.sha256, bytes: row.byte_size })) throw Error("PERSONAL_MEDIA_FILE_DAMAGED");
          return await file.bytes();
        } finally { if (file.exists) file.delete(); recordPersonalTiming("media_read", performance.now() - started); }
      },
    };
  }
}

async function prepare(folder: string, progress?: StorageProgress) {
  const started=performance.now();
  progress?.("opening");
  await initializeLocalSchema(raw);
  const files = new AndroidLibraryFiles(folder, progress);
  try {
    await files.initialize();
    const journal = new PersonalJournal(raw, files);
    await journal.open();
    // The index is optional. A first real lookup will share this work.
    void files.primeMediaIndex().catch(()=>{});
    // Update this device's grant after restore; it is never a media identity.
    await raw.runAsync("INSERT OR REPLACE INTO _library_private(key,value) VALUES('tree_uri',?)", folder);
    selection.create({ overwrite: true }); selection.write(JSON.stringify({ version: 1, folder }));
    ready = { driver: new JournaledDriver(raw, journal, true), media: files.media(), folder };
    recordPersonalTiming("library_open",performance.now()-started);
    return true;
  } catch (error) { await files.close(); throw error; }
}
export async function preparePersonalStorage(progress?: StorageProgress): Promise<boolean> {
  if (ready) return true;
  if (preparing) return preparing;
  if (!selection.exists) return false;
  // Install the shared promise before the first await. Two startup screens
  // must never initialise or replay the same SQLite connection concurrently.
  preparing = (async () => {
    const saved = JSON.parse(await selection.text()) as { version: number; folder: string };
    if (saved.version !== 1 || typeof saved.folder !== "string") throw Error("PERSONAL_FOLDER_UNAVAILABLE");
    return prepare(saved.folder, progress);
  })();
  try { return await preparing; } finally { preparing = undefined; }
}
export async function choosePersonalStorage(progress?: StorageProgress): Promise<boolean> {
  if (ready) return true;
  const result = await saf.requestDirectoryPermissionsAsync(saf.getUriForDirectoryInRoot("Documents"));
  if (!result.granted) return false;
  return prepare(result.directoryUri, progress);
}
export function preparedPersonalStorage() {
  if (!ready) throw Error("PERSONAL_FOLDER_REQUIRED");
  return ready;
}
export function personalFolderLabel() {
  if (!ready) return "";
  return decodeURIComponent(ready.folder.split("/tree/")[1].split("/document/")[0]).replace(/^[^:]+:/, "");
}
