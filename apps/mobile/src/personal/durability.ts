import type { SqlDriver, SqlValue } from "../cache/store";

export const emptyHead = "0".repeat(64);
export type LibraryCursor = { library_id: string; sequence: number; hash: string };
export type LibraryHeader = { format: "memory-loop-personal-library"; version: 1; id: string; sqlite_schema: 2; created_at: string;
  replaces?: { library_id: string; hash: string } };
export type LibraryBlob = { name: string; sha256: string; bytes: number };
export type LibrarySnapshot = { format: "memory-loop-personal-checkpoint"; version: 1; cursor: LibraryCursor; database: LibraryBlob };
type CommitPayload = { format: "memory-loop-personal-change"; version: 1; library_id: string; sequence: number; previous: string; changes: LibraryBlob };
type LibraryCommit = CommitPayload & { hash: string };
export type ChangeSession = { capture(): Promise<Uint8Array>; close(): Promise<void> };
export interface ChangeDatabase extends SqlDriver {
  createSession(): Promise<ChangeSession>;
  applyChangeset(bytes: Uint8Array): Promise<void>;
  cursor(): Promise<LibraryCursor | null>;
  setCursor(cursor: LibraryCursor): Promise<void>;
  hasNotes(): Promise<boolean>;
}
/** Only this small port knows Android document URIs. The journal, recovery
 * order and SQLite changesets can also be tested with actual desktop SQLite. */
export interface LibraryFiles {
  header(): Promise<LibraryHeader | null>;
  createHeader(header: LibraryHeader): Promise<void>;
  list(kind: "commits" | "snapshots"): Promise<string[]>;
  readJson(kind: "commits" | "snapshots", name: string): Promise<unknown>;
  publishJson(kind: "commits" | "snapshots", name: string, value: unknown): Promise<void>;
  publishChanges(name: string, bytes: Uint8Array): Promise<LibraryBlob>;
  verifyChanges?(blob:LibraryBlob): Promise<void>;
  readChanges(blob: LibraryBlob): Promise<Uint8Array>;
  saveDatabase(name: string): Promise<LibraryBlob>;
  verifyDatabase(blob: LibraryBlob): Promise<boolean>;
  restoreDatabase(blob: LibraryBlob): Promise<void>;
  verifyMedia(): Promise<void>;
  migratePrivateMedia(): Promise<void>;
  remove(kind: "commits" | "snapshots", names: string[]): Promise<void>;
  hashText(text: string): Promise<string>;
  uuid(): string;
}
const hashPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sequence = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) < 1e12;
const stamp = (n: number) => String(n).padStart(12, "0");
function cursorValid(c: LibraryCursor, id: string) { return c && c.library_id === id && sequence(c.sequence) && hashPattern.test(c.hash); }
function blobValid(b: LibraryBlob) { return b && /^[A-Za-z0-9_.-]{1,240}$/.test(b.name) && !b.name.startsWith(".") && hashPattern.test(b.sha256) && Number.isSafeInteger(b.bytes) && b.bytes >= 0; }

/** Each successful mutation has an immutable, hashed SQLite changeset in the
 * selected folder before its private working DB commits. Media are immutable
 * files referenced by the same IDs in every checkpoint and card template. */
export class PersonalJournal {
  private head!: LibraryCursor;
  private snapshots: { name: string; value: LibrarySnapshot }[] = [];
  private commits: LibraryCommit[] = [];
  private needsScan = false;
  constructor(private db: ChangeDatabase, private files: LibraryFiles) {}
  async open() {
    let header = await this.files.header();
    if (!header) {
      // Creating a second folder must not silently abandon an already attached
      // library. Reselecting the original folder restores its granted access.
      if (await this.db.cursor()) throw Error("PERSONAL_ORIGINAL_FOLDER_REQUIRED");
      header = { format: "memory-loop-personal-library", version: 1, id: this.files.uuid(), sqlite_schema: 2, created_at: new Date().toISOString() };
      await this.files.createHeader(header);
      this.head = { library_id: header.id, sequence: 0, hash: emptyHead };
      await this.db.setCursor(this.head);
      await this.files.migratePrivateMedia();
      await this.checkpoint();
      return;
    }
    if (header.format !== "memory-loop-personal-library" || header.version !== 1 || header.sqlite_schema !== 2 || !uuidPattern.test(header.id)) throw Error("PERSONAL_LIBRARY_FORMAT_UNSUPPORTED");
    const previous = await this.db.cursor();
    if (previous && previous.library_id !== header.id && await this.db.hasNotes() &&
        (header.replaces?.library_id !== previous.library_id || header.replaces?.hash !== previous.hash)) throw Error("PERSONAL_DIFFERENT_COLLECTION");
    if (!previous && await this.db.hasNotes()) throw Error("PERSONAL_DIFFERENT_COLLECTION");
    if (previous?.library_id === header.id && previous.sequence === 0 && previous.hash === emptyHead &&
        !(await this.files.list("snapshots")).some(name => /^checkpoint-\d{12}-/.test(name))) {
      this.head = previous;
      await this.files.migratePrivateMedia();
      await this.checkpoint();
      return;
    }
    await this.scan(header.id);
    const base = this.snapshots[0].value;
    const chain = new Map<number, string>([[base.cursor.sequence, base.cursor.hash], ...this.commits.map(c => [c.sequence, c.hash] as [number, string])]);
    if (previous?.library_id === header.id && previous.sequence > this.head.sequence) throw Error("PERSONAL_FOLDER_OLDER_THAN_DEVICE");
    const reusable = previous && previous.library_id === header.id && chain.get(previous.sequence) === previous.hash;
    if (!reusable) {
      await this.files.restoreDatabase(base.database);
      await this.db.setCursor(base.cursor);
    }
    await this.catchUp();
    // A fresh installation validates all media before opening the collection.
    // Ordinary questions never scan the collection or reread every media file.
    if (!reusable) await this.files.verifyMedia();
  }
  private async scan(id: string) {
    const snapshots: typeof this.snapshots = [];
    let requiredSequence = 0;
    for (const name of await this.files.list("snapshots")) {
      const match = name.match(/^checkpoint-(\d{12})-[a-f0-9-]{36}\.json$/);
      if (!match) continue;
      requiredSequence = Math.max(requiredSequence, Number(match[1]));
      try {
        const value = await this.files.readJson("snapshots", name) as LibrarySnapshot;
        if (value.format !== "memory-loop-personal-checkpoint" || value.version !== 1 || !cursorValid(value.cursor, id) || value.cursor.sequence !== Number(match[1]) || !blobValid(value.database)) continue;
        if (await this.files.verifyDatabase(value.database)) snapshots.push({ name, value });
      } catch { /* An older verified checkpoint plus its journal can recover it. */ }
    }
    snapshots.sort((a, b) => b.value.cursor.sequence - a.value.cursor.sequence);
    if (!snapshots.length) throw Error("PERSONAL_NO_VALID_CHECKPOINT");
    this.snapshots = snapshots;
    const base = snapshots[0].value.cursor;
    let head = base;
    const commits: LibraryCommit[] = [];
    const names=(await this.files.list("commits")).sort().filter(name=>{
      const match=name.match(/^commit-(\d{12})-[a-f0-9]{64}\.json$/);
      return match && Number(match[1])>base.sequence;
    });
    // Prefetch at most four small manifests. Check every link in order.
    for(let offset=0;offset<names.length;offset+=4){
      const batch=await Promise.all(names.slice(offset,offset+4).map(async name=>({
        name,value:await this.files.readJson("commits",name) as LibraryCommit,
      })));
      for(const {name,value} of batch){
      const match = name.match(/^commit-(\d{12})-([a-f0-9]{64})\.json$/);
      if (!match || Number(match[1]) <= base.sequence) continue;
      const payload: CommitPayload = { format: value.format, version: value.version, library_id: value.library_id,
        sequence: value.sequence, previous: value.previous, changes: value.changes };
      if (payload.format !== "memory-loop-personal-change" || payload.version !== 1 || payload.library_id !== id ||
          !sequence(payload.sequence) || payload.sequence !== Number(match[1]) || payload.sequence !== head.sequence + 1 ||
          payload.previous !== head.hash || !blobValid(payload.changes) || value.hash !== match[2] || await this.files.hashText(JSON.stringify(payload)) !== value.hash)
        throw Error("PERSONAL_JOURNAL_DAMAGED_OR_FORKED");
      if(this.files.verifyChanges)await this.files.verifyChanges(value.changes);
      else await this.files.readChanges(value.changes);
      commits.push(value); head = { library_id: id, sequence: value.sequence, hash: value.hash };
      }
    }
    if (head.sequence < requiredSequence) throw Error("PERSONAL_CHECKPOINT_RECOVERY_GAP");
    this.commits = commits; this.head = head; this.needsScan = false;
  }
  async catchUp() {
    if (this.needsScan) await this.scan(this.head.library_id);
    const local = await this.db.cursor();
    if (!local || local.library_id !== this.head.library_id || local.sequence > this.head.sequence) throw Error("PERSONAL_JOURNAL_CURSOR_MISMATCH");
    for (const record of this.commits) {
      if (record.sequence <= local.sequence) continue;
      const before = await this.db.cursor();
      if (before?.sequence !== record.sequence - 1 || before.hash !== record.previous) throw Error("PERSONAL_JOURNAL_CURSOR_MISMATCH");
      const bytes = await this.files.readChanges(record.changes);
      await this.db.execAsync("BEGIN IMMEDIATE");
      try {
        await this.db.applyChangeset(bytes);
        await this.db.setCursor({ library_id: this.head.library_id, sequence: record.sequence, hash: record.hash });
        await this.db.execAsync("COMMIT");
      } catch (error) { await this.db.execAsync("ROLLBACK"); throw error; }
    }
    const now = await this.db.cursor();
    if (now?.sequence !== this.head.sequence || now.hash !== this.head.hash) throw Error("PERSONAL_JOURNAL_CURSOR_MISMATCH");
  }
  async append(bytes: Uint8Array): Promise<LibraryCursor> {
    this.needsScan = true; // A failed publish may have completed before disconnect.
    const next = this.head.sequence + 1;
    const changes = await this.files.publishChanges(`change-${stamp(next)}-${this.files.uuid()}.bin`, bytes);
    const payload: CommitPayload = { format: "memory-loop-personal-change", version: 1,
      library_id: this.head.library_id, sequence: next, previous: this.head.hash, changes };
    const hash = await this.files.hashText(JSON.stringify(payload));
    const record = { ...payload, hash };
    await this.files.publishJson("commits", `commit-${stamp(next)}-${hash}.json`, record);
    this.commits.push(record); this.head = { library_id: this.head.library_id, sequence: next, hash };
    this.needsScan = false;
    return this.head;
  }
  async protectSchedule() {
    await this.catchUp();
    // Reuse an exact verified restore point on retry. A normal checkpoint
    // includes the database and media links, never duplicate media bytes.
    const latest = this.snapshots[0]?.value;
    if (latest?.cursor.hash === this.head.hash && latest.cursor.sequence === this.head.sequence) {
      if (!(await this.files.verifyDatabase(latest.database))) throw Error("ROLLBACK_BACKUP_DAMAGED");
      return;
    }
    await this.checkpoint(true);
  }
  // Retire only files below both recovery points. This background work
  // never touches the working database or a newly appended journal record.
  private cleanup: Promise<void> = Promise.resolve();
  async afterCommit(deferCleanup = false) {
    if (this.head.sequence - (this.snapshots[0]?.value.cursor.sequence ?? 0) < 100) return;
    try { await this.checkpoint(false, deferCleanup); } catch { /* The verified journal already saved the answer. Retry a checkpoint on a later commit. */ }
  }
  private async checkpoint(verify = false, deferCleanup = false) {
    const id = this.files.uuid(), name = `checkpoint-${stamp(this.head.sequence)}-${id}.json`;
    const database = await this.files.saveDatabase(`state-${stamp(this.head.sequence)}-${id}.sqlite`);
    if (verify && !(await this.files.verifyDatabase(database))) throw Error("ROLLBACK_BACKUP_DAMAGED");
    const value: LibrarySnapshot = { format: "memory-loop-personal-checkpoint", version: 1, cursor: { ...this.head }, database };
    await this.files.publishJson("snapshots", name, value);
    this.snapshots.unshift({ name, value });
    // Two small DB checkpoints permit recovery if the newest one is damaged.
    // Both reference the same media files; no media copy is made here.
    const obsolete = this.snapshots.splice(2);
    const oldest = this.snapshots.at(-1)!.value.cursor.sequence;
    this.commits = this.commits.filter(c => c.sequence > oldest);
    const retired = obsolete.flatMap(s => [s.name, s.value.database.name]);
    // Serialise sweeps with each other, not with the next answer. A failed
    // sweep leaves redundant history for a later pass. Both checkpoints stay.
    const sweep = this.cleanup.then(() => this.retire(retired, oldest));
    this.cleanup = sweep.catch(() => {});
    if (!deferCleanup) await sweep;
  }
  private async retire(retired: string[], oldest: number) {
    await this.files.remove("snapshots", retired);
    const retiredNames: string[] = [];
    for (const oldName of await this.files.list("commits")) {
      const match = oldName.match(/^commit-(\d{12})-[a-f0-9]{64}\.json$/);
      if (!match || Number(match[1]) > oldest) continue;
      const old = await this.files.readJson("commits", oldName) as LibraryCommit;
      if (old.library_id !== this.head.library_id || old.sequence !== Number(match[1]) ||
          !blobValid(old.changes) || !old.changes.name.startsWith("change-" + match[1] + "-") ||
          !old.changes.name.endsWith(".bin")) throw Error("PERSONAL_JOURNAL_DAMAGED_OR_FORKED");
      retiredNames.push(oldName, old.changes.name);
    }
    await this.files.remove("commits", retiredNames);
  }
}

/** Keep the receipt, card, history and journal in one recoverable order.
 * A failed external write rolls back the working DB. A published record whose
 * SQLite COMMIT failed is replayed before the next operation, including its
 * idempotency receipt, so retrying cannot grade the card twice. */
export class JournaledDriver implements SqlDriver {
  private session: ChangeSession | undefined;
  private maintenance: Promise<void> = Promise.resolve();
  constructor(private db: ChangeDatabase, private journal: PersonalJournal, private deferRotation=false) {}
  async protectSchedule() {
    if (this.session) throw Error("ROLLBACK_BUSY");
    await this.maintenance;
    await this.journal.protectSchedule();
  }
  async execAsync(sql: string) {
    if (sql.trim() === "BEGIN IMMEDIATE") {
      await this.maintenance;
      await this.journal.catchUp();
      await this.db.execAsync(sql);
      try { this.session = await this.db.createSession(); }
      catch (error) { await this.db.execAsync("ROLLBACK"); throw error; }
      return;
    }
    if (sql.trim() === "COMMIT" && this.session) {
      const session = this.session; this.session = undefined;
      let bytes: Uint8Array;
      try { bytes = await session.capture(); } finally { await session.close(); }
      // Android refuses larger changesets during recovery. Refuse them
      // before publishing, so a large operation cannot strand the folder.
      if (bytes.length > 16 * 1024 * 1024) throw Error("PERSONAL_CHANGESET_TOO_LARGE");
      if (bytes.length) {
        const cursor = await this.journal.append(bytes);
        await this.db.setCursor(cursor);
      }
      await this.db.execAsync(sql);
      // Both copies of the change are durable now. Let the caller render
      // immediately, but never overlap the snapshot with a new transaction.
      if(bytes.length) {
        this.maintenance=this.journal.afterCommit(this.deferRotation);
        if(!this.deferRotation)await this.maintenance;
      }
      return;
    }
    if (sql.trim() === "ROLLBACK") {
      await this.session?.close(); this.session = undefined;
    }
    await this.db.execAsync(sql);
  }
  async runAsync(sql: string, ...values: SqlValue[]): Promise<unknown> {
    if (this.session) return this.db.runAsync(sql, ...values);
    // Schema defaults may be inserted outside a route's explicit transaction.
    await this.execAsync("BEGIN IMMEDIATE");
    try { const value = await this.db.runAsync(sql, ...values); await this.execAsync("COMMIT"); return value; }
    catch (error) { await this.execAsync("ROLLBACK"); throw error; }
  }
  getFirstAsync<T>(sql: string, ...values: SqlValue[]) { return this.db.getFirstAsync<T>(sql, ...values); }
  getAllAsync<T>(sql: string, ...values: SqlValue[]) { return this.db.getAllAsync<T>(sql, ...values); }
}
