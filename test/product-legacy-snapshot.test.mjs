import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { legacyFixture } from "./helpers/product-fixture.mjs";
import { hashFile } from "../src/product/legacy-snapshot.mjs";
test("online and write-frozen snapshots preserve SQLite and media without changing the source", async () => {
  const f = await legacyFixture();
  try {
    const before = await hashFile(f.sqlitePath);
    execFileSync("python3", [
      "-c",
      `import importlib.util,sys
s=importlib.util.spec_from_file_location('snapshot','deploy/product/snapshot-sqlite.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
m.snapshot(sys.argv[1],sys.argv[2],sys.argv[3],True,'Europe/London')`,
      f.sqlitePath,
      f.mediaRoot,
      join(f.root, "snapshot"),
    ]);
    const manifest = JSON.parse(
      await readFile(join(f.root, "snapshot/manifest.json"), "utf8"),
    );
    assert.equal(manifest.frozen, true);
    assert.equal(manifest.media_files, 3);
    assert.deepEqual(await hashFile(f.sqlitePath), before);
    assert.equal(
      (await hashFile(join(f.root, "snapshot/collection.sqlite"))).sha256,
      manifest.database_sha256,
    );
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});
