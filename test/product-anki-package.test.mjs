import { syntheticApkg } from "./helpers/anki-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectAnki } from "../src/product/anki-package.mjs";
import { validateMediaBytes } from "../src/product/media-limits.mjs";
test("legacy and modern Anki collections are inspected without running templates and preserve fields/media provenance", async () => {
  const work = await mkdtemp(join(tmpdir(), "memory-loop-anki-test-"));
  try {
    for (const mode of ["legacy", "modern"]) {
      const prepared = await inspectAnki(await syntheticApkg(work, mode));
      try {
        assert.equal(prepared.payload.notes.length, 1);
        assert.equal(
          prepared.payload.notes[0].fields.HintEN,
          "A serious request",
        );
        assert.equal(prepared.payload.notes[0].fields.meaning_ru, "просьба");
        assert.equal(prepared.payload.scheduling, "fresh");
        assert.equal(prepared.payload.media.length, 2);
        for (const m of prepared.payload.media)
          validateMediaBytes(
            await readFile(join(prepared.directory, m.file)),
            m.mime_type,
          );
      } finally {
        await prepared.cleanup();
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
test("unsafe media names, links, duplicate ZIP entries, expansion bombs and cancellation fail without leaving staging files", async () => {
  const work = await mkdtemp(join(tmpdir(), "memory-loop-anki-bad-")),
    staging = join(work, "staging");
  try {
    for (const mode of ["traversal", "symlink", "bomb", "duplicate"]) {
      await assert.rejects(
        inspectAnki(await syntheticApkg(work, mode), { workRoot: staging }),
      );
      assert.deepEqual(await readdir(staging), []);
    }
    const signal = AbortSignal.abort();
    await assert.rejects(
      inspectAnki(await syntheticApkg(work), { signal, workRoot: staging }),
      { code: "CANCELLED" },
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
