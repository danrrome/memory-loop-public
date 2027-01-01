/** An advisory index of provider-issued document URIs. These are opaque IDs:
 * never construct a child's ID from its filename or grant broader access.
 * Reading an indexed file still goes through Android and its content hash. */
export type DirectoryEntry = { name: string; uri: string };
export type DirectoryIndexSnapshot = { version: 1; scope: string; entries: DirectoryEntry[] };
type IndexIO = {
  list(): Promise<DirectoryEntry[]>;
  readCache(): Promise<unknown>;
  writeCache(value: DirectoryIndexSnapshot): Promise<void>;
};
const maximumEntries = 100_000;
const safeName = (name: string) => /^[A-Za-z0-9_.-]{1,240}$/.test(name) && !name.startsWith(".");

// A cached URI must use the exact external-storage tree that the user picked.
// Android checks membership and the persisted grant again when it is opened.
function treeId(value: string, document: boolean) {
  // Validate the fixed authority and grant shape without invoking the general
  // URL parser once for each of tens of thousands of cached media entries.
  const match = value.match(document
    ? /^content:\/\/com\.android\.externalstorage\.documents\/tree\/([^/?#]+)\/document\/([^/?#]+)$/
    : /^content:\/\/com\.android\.externalstorage\.documents\/tree\/([^/?#]+)(?:\/document\/[^/?#]+)?$/);
  if (!match) throw Error("PERSONAL_UNSAFE_DIRECTORY_INDEX");
  return decodeURIComponent(match[1]);
}

export class PersonalDirectoryIndex {
  private current: Map<string, string> | undefined;
  private pending: Promise<Map<string, string>> | undefined;
  private restoredCache = false;
  constructor(private scope: string, private io: IndexIO) { treeId(scope, false); }

  private validate(rows: unknown, strict: boolean) {
    if (!Array.isArray(rows) || rows.length > maximumEntries) throw Error("PERSONAL_INVALID_DIRECTORY_INDEX");
    const result = new Map<string, string>(), tree = treeId(this.scope, false);
    for (const row of rows) {
      if (!row || typeof row.name !== "string" || typeof row.uri !== "string" || row.uri.length > 8192)
        throw Error("PERSONAL_INVALID_DIRECTORY_INDEX");
      // Unrelated files in a selected folder cannot be library filenames.
      // Ignore those from the provider, but reject a malformed saved cache.
      if (!safeName(row.name)) { if (strict) throw Error("PERSONAL_INVALID_DIRECTORY_INDEX"); else continue; }
      if (treeId(row.uri, true) !== tree) throw Error("PERSONAL_UNSAFE_DIRECTORY_INDEX");
      if (result.has(row.name)) throw Error("PERSONAL_DUPLICATE_FILE_NAME");
      result.set(row.name, row.uri);
    }
    return result;
  }

  private async save(entries: Map<string, string>) {
    try {
      await this.io.writeCache({ version: 1, scope: this.scope,
        entries: [...entries].filter(([name]) => safeName(name)).map(([name, uri]) => ({ name, uri })) });
    } catch { /* An optional cache must never prevent a durable answer. */ }
  }

  private async cached() {
    try {
      const saved = await this.io.readCache() as DirectoryIndexSnapshot | null;
      if (saved?.version === 1 && saved.scope === this.scope) {
        return this.validate(saved.entries, true);
      }
    } catch { /* A truncated, outdated or corrupt cache is rebuilt once. */ }
    return undefined;
  }

  // A card can open while startup is still reading the index. Join that
  // read so a late cache hit cannot overwrite a newer provider scan.
  private warming?: Promise<boolean>;
  primeCached() {
    if (!this.warming) this.warming = this.warm().finally(() => { this.warming = undefined; });
    return this.warming;
  }

  private async warm() {
    if (this.current) return true;
    if (this.pending) { await this.pending; return true; }
    // Read an existing private index while the deck list becomes interactive.
    // This operation never starts a provider-wide query when no cache exists.
    const cached = await this.cached();
    if (!cached) return false;
    this.current = cached;
    this.restoredCache = true;
    return true;
  }

  private async load() {
    const cached = await this.cached();
    if (cached) { this.restoredCache = true; return cached; }
    this.restoredCache = false;
    const entries = this.validate(await this.io.list(), false);
    await this.save(entries);
    return entries;
  }

  async entries(): Promise<Map<string, string>> {
    if (this.warming) await this.warming;
    if (this.current) return this.current;
    // Images and audio mount together. Share one enumeration instead of
    // starting another complete provider query for each simultaneous asset.
    if (!this.pending) this.pending = this.load();
    const operation = this.pending;
    try { return this.current = await operation; }
    finally { if (this.pending === operation) this.pending = undefined; }
  }

  async find(name: string) {
    if (!safeName(name)) throw Error("PERSONAL_UNSAFE_FILE_NAME");
    let entries = await this.entries();
    if (!entries.has(name) && (this.restoredCache || this.pending)) {
      // An externally added immutable file may be newer than this cache.
      // Refresh on a miss, but do not rescan for every ordinary known file.
      this.invalidate();
      entries = await this.entries();
    }
    return entries.get(name);
  }

  invalidate() {
    // A failed publish may already have renamed its file. The next attempt
    // must inspect the provider rather than trusting an older private cache.
    this.current = undefined;
    this.restoredCache = false;
    this.io = { ...this.io, readCache: async () => null };
  }

  async persist() { await this.save(await this.entries()); }
}
