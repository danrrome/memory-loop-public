import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  workerConfigured,
  workerFixture,
} from "./helpers/product-worker-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { seedCollection } from "./helpers/product-isolation-fixture.mjs";
import { syntheticApkg } from "./helpers/anki-fixture.mjs";
import { ankiImportHandler } from "../src/product/anki-import.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
test(
  "APKG imports private linked media and fresh cards, reimport never replaces notes or schedules",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      directory = await mkdtemp(join(tmpdir(), "anki-worker-test-"));
    f.mediaRoot = directory;
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b),
        bytes = await syntheticApkg(directory, "legacy");
      const upload = await apiRequest(f, "POST", "/api/v1/media", {
        binary: bytes,
        headers: { "content-type": "application/zip" },
      });
      assert.equal(upload.status, 201);
      const create = async (token, deck, asset) => {
        const r = await apiRequest(f, "POST", "/api/v1/imports", {
          token,
          body: { deck_id: String(deck), asset_id: asset },
        });
        assert.equal(r.status, 202);
        return r.json().id;
      };
      const id = await create("a", a.deck.id, upload.json().id),
        handlers = { import: ankiImportHandler({ mediaRoot: directory }) };
      let result = await runWorkerOnce(f.worker, {
        jobId: id,
        handlers,
        clock: () => new Date(Date.now() + 100),
      });
      assert.equal(result.status, "completed", JSON.stringify(result));
      assert.equal(result.result.imported, 1);
      const notes = await f.admin.query(
        "SELECT * FROM product.notes WHERE user_id=$1 AND source_guid='synthetic-anki-guid'",
        [f.a.context.userId],
      );
      const note = notes.rows[0];
      assert.equal(note.word, "appeal");
      assert.match(note.audio, /\[sound:[0-9a-f-]{36}\]/);
      const cards = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 AND note_id=$2 ORDER BY id",
          [f.a.context.userId, note.id],
        )
      ).rows;
      assert.equal(cards.length, 4);
      assert.equal(
        cards.every((c) => c.reps === 0 && c.state === 0),
        true,
      );
      const media = (
        await f.admin.query(
          "SELECT a.* FROM product.media_assets a JOIN product.note_media n ON n.asset_id=a.id WHERE n.note_id=$1",
          [note.id],
        )
      ).rows;
      assert.equal(media.length, 2);
      assert.equal(
        media.every((a) => a.provenance.source === "anki_import"),
        true,
      );
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/media/" + media[0].id, {
            token: "b",
          })
        ).status,
        404,
      );
      await f.admin.query(
        "UPDATE product.notes SET word='manual edit',version=2 WHERE id=$1",
        [note.id],
      );
      const repeat = await create("a", a.deck.id, upload.json().id);
      result = await runWorkerOnce(f.worker, {
        jobId: repeat,
        handlers,
        clock: () => new Date(Date.now() + 100),
      });
      assert.equal(result.result.imported, 0);
      assert.equal(result.result.reused, true);
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 AND note_id=$2 ORDER BY id",
            [f.a.context.userId, note.id],
          )
        ).rows,
        cards,
      );
      assert.equal(
        (
          await f.admin.query("SELECT word FROM product.notes WHERE id=$1", [
            note.id,
          ])
        ).rows[0].word,
        "manual edit",
      );
      const modern = await syntheticApkg(directory, "modern");
      const newUpload = await apiRequest(f, "POST", "/api/v1/media", {
        binary: modern,
        headers: { "content-type": "application/zip" },
      });
      const newJob = await create("a", a.deck.id, newUpload.json().id);
      result = await runWorkerOnce(f.worker, {
        jobId: newJob,
        handlers,
        clock: () => new Date(Date.now() + 100),
      });
      assert.equal(result.result.skipped, 1);
      assert.equal(result.result.media, 0);
      const other = await apiRequest(f, "POST", "/api/v1/media", {
        token: "b",
        binary: bytes,
        headers: { "content-type": "application/zip" },
      });
      const otherId = await create("b", b.deck.id, other.json().id);
      result = await runWorkerOnce(f.worker, {
        jobId: otherId,
        handlers,
        clock: () => new Date(Date.now() + 100),
      });
      assert.equal(result.result.imported, 1);
      assert.deepEqual(await readdir(join(directory, ".work")), []);
    } finally {
      await f.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
