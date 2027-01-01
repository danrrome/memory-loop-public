import test from "node:test";
import assert from "node:assert/strict";
import { PersonalDirectoryIndex, type DirectoryEntry, type DirectoryIndexSnapshot } from "../src/personal/directory-index";

const grant = "content://com.android.externalstorage.documents/tree/primary%3ADocuments%2FMemoryLoop";
const scope = grant + "/document/primary%3ADocuments%2FMemoryLoop%2Fmedia";
// Opaque document IDs deliberately do not resemble filenames. The index must
// preserve IDs returned by the provider instead of constructing a file path.
const entry = (n: number): DirectoryEntry => ({ name: `asset-${n}.bin`, uri: grant + `/document/opaque-${n}` });
function fixture(rows: DirectoryEntry[], initial: unknown = null) {
  let saved = initial, scans = 0, saves = 0;
  const io = {
    list: async () => { scans++; return rows; },
    readCache: async () => saved,
    writeCache: async (value: DirectoryIndexSnapshot) => { saves++; saved = structuredClone(value); },
  };
  return { index: new PersonalDirectoryIndex(scope, io), io,
    stats: () => ({ scans, saves }), saved: () => saved };
}

test("simultaneous first image and audio share one 19736-entry scan", async () => {
  const rows = Array.from({ length: 19736 }, (_, n) => entry(n)), f = fixture(rows);
  const found = await Promise.all([f.index.find(rows[0].name), f.index.find(rows[19735].name), f.index.entries()]);
  assert.equal(found[0], rows[0].uri); assert.equal(found[1], rows[19735].uri);
  assert.equal((found[2] as Map<string, string>).size, 19736);
  assert.deepEqual(f.stats(), { scans: 1, saves: 1 });
});

test("a later app process loads its private index without a directory scan", async () => {
  const rows = [entry(1), entry(2)], f = fixture(rows);
  await f.index.find(rows[0].name);
  const restarted = fixture(rows, f.saved());
  assert.equal(await restarted.index.find(rows[1].name), rows[1].uri);
  assert.deepEqual(restarted.stats(), { scans: 0, saves: 0 });
});

test("priming a missing cache never starts a directory query", async () => {
  const f = fixture([entry(1)]);
  assert.equal(await f.index.primeCached(), false);
  assert.deepEqual(f.stats(), { scans: 0, saves: 0 });
  assert.equal(await f.index.find(entry(1).name), entry(1).uri);
  assert.equal(f.stats().scans, 1);
});

test("a lookup during startup joins the pending private index read", async () => {
  const rows = [entry(1)];
  let reads = 0;
  const f = fixture(rows);
  const index = new PersonalDirectoryIndex(scope, { ...f.io,
    readCache: async () => { reads++; await Promise.resolve(); return { version: 1, scope, entries: rows }; } });
  const [, uri] = await Promise.all([index.primeCached(), index.find(entry(1).name)]);
  assert.equal(uri, entry(1).uri);
  assert.equal(reads, 1);
  assert.equal(f.stats().scans, 0);
});

test("a valid cache is primed before file lookup without another cache read", async () => {
  const f = fixture([entry(1)]); await f.index.entries();
  let reads = 0;
  const index = new PersonalDirectoryIndex(scope, { ...f.io,
    readCache: async () => { reads++; return f.saved(); } });
  assert.equal(await index.primeCached(), true);
  assert.equal(await index.find(entry(1).name), entry(1).uri);
  assert.equal(reads, 1);
  assert.equal(f.stats().scans, 1);
});

test("concurrent misses in an older cache refresh once and discover a new immutable file", async () => {
  const old = fixture([entry(1)]); await old.index.entries();
  const changed = fixture([entry(1), entry(2)], old.saved());
  assert.deepEqual(await Promise.all([changed.index.find(entry(2).name), changed.index.find(entry(2).name)]), [entry(2).uri, entry(2).uri]);
  assert.equal(changed.stats().scans, 1);
  assert.equal(await changed.index.find("absent.bin"), undefined);
  assert.equal(changed.stats().scans, 1);
});

test("wrong-folder, truncated and wrong-tree caches are discarded", async () => {
  for (const saved of ["partial", { version: 1, scope: scope + "-other", entries: [entry(1)] },
    { version: 1, scope, entries: [{ name: entry(1).name, uri: "content://com.android.externalstorage.documents/tree/other/document/other" }] }]) {
    const f = fixture([entry(1)], saved);
    assert.equal(await f.index.find(entry(1).name), entry(1).uri);
    assert.equal(f.stats().scans, 1);
  }
});

test("a provider duplicate or URI outside the selected grant is rejected", async () => {
  await assert.rejects(fixture([entry(1), entry(1)]).index.entries(), /DUPLICATE/);
  await assert.rejects(fixture([{ ...entry(1), uri: "file:///private/file" }]).index.entries(), /UNSAFE/);
  await assert.rejects(fixture([{ ...entry(1), uri: "content://com.android.externalstorage.documents/tree/other/document/opaque" }]).index.entries(), /UNSAFE/);
  await assert.rejects(fixture([entry(1)]).index.find("../outside.bin"), /UNSAFE/);
});

test("a cache write failure does not prevent reading the provider's file", async () => {
  const f = fixture([entry(1)]);
  const index = new PersonalDirectoryIndex(scope, { ...f.io, writeCache: async () => { throw Error("disk full"); } });
  assert.equal(await index.find(entry(1).name), entry(1).uri);
});

test("after an ambiguous publish the next access reloads the provider", async () => {
  const rows = [entry(1)], f = fixture(rows);
  const values = await f.index.entries();
  // A partial cache mutation must not hide the final provider-issued URI.
  values.delete(entry(1).name); f.index.invalidate();
  assert.equal(await f.index.find(entry(1).name), entry(1).uri);
  assert.equal(f.stats().scans, 2);
});

test("unrelated unsafe filenames are ignored, but a failed query remains retryable", async () => {
  const f = fixture([entry(1), { name: "../unrelated", uri: grant + "/document/opaque-extra" }]);
  assert.equal((await f.index.entries()).size, 1);
  let calls = 0;
  const index = new PersonalDirectoryIndex(scope, { ...f.io, readCache: async () => null,
    list: async () => { if (++calls === 1) throw Error("provider unavailable"); return [entry(1)]; } });
  await assert.rejects(index.entries(), /provider unavailable/);
  assert.equal(await index.find(entry(1).name), entry(1).uri);
});
