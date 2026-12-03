import test from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, readdir, utimes, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  workerConfigured,
  workerFixture,
} from "./helpers/product-worker-fixture.mjs";
import { seedCollection } from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { syntheticApkg } from "./helpers/anki-fixture.mjs";
import { ankiImportHandler } from "../src/product/anki-import.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
import { collectPrivateGarbage } from "../src/product/media-cleanup.mjs";
test(
  "a killed import worker is reclaimed once and its abandoned staging is collected",
  { skip: !workerConfigured, timeout: 45000 },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "worker-crash-test-"));
    f.mediaRoot = root;
    let child;
    try {
      const a = await seedCollection(f, f.a),
        bytes = await syntheticApkg(root, "modern"),
        asset = (
          await apiRequest(f, "POST", "/api/v1/media", {
            binary: bytes,
            headers: { "content-type": "application/zip" },
          })
        ).json(),
        job = (
          await apiRequest(f, "POST", "/api/v1/imports", {
            body: { deck_id: a.deck.id, asset_id: asset.id },
          })
        ).json();
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
      url.username = process.env.PRODUCT_WORKER_TEST_ROLE;
      child = fork(
        new URL("./helpers/product-worker-child.mjs", import.meta.url),
        [],
        {
          env: {
            ...process.env,
            PRODUCT_WORKER_DATABASE_URL: url.toString(),
            PRODUCT_MEDIA_ROOT: root,
            SYNTHETIC_JOB_ID: job.id,
          },
          stdio: ["ignore", "ignore", "inherit", "ipc"],
        },
      );
      await Promise.race([
        once(child, "message"),
        new Promise((_, reject) => {
          const t = setTimeout(
            () => reject(Error("Worker did not prepare")),
            20000,
          );
          t.unref();
        }),
      ]);
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int AS n FROM product.notes WHERE user_id=$1 AND source_guid='synthetic-anki-guid'",
            [f.a.context.userId],
          )
        ).rows[0].n,
        0,
      );
      const work = join(root, ".work"),
        stale = await readdir(work);
      assert.equal(stale.length, 1);
      await f.admin.query(
        "UPDATE product.jobs SET lease_until=now()-interval '1 second' WHERE id=$1",
        [job.id],
      );
      const handlers = { import: ankiImportHandler({ mediaRoot: root }) };
      await runWorkerOnce(f.worker, { jobId: job.id, handlers });
      const r = await runWorkerOnce(f.worker, {
        jobId: job.id,
        handlers,
        clock: () => new Date(Date.now() + 10000),
      });
      assert.equal(r.status, "completed", JSON.stringify(r));
      assert.equal(r.result.imported, 1);
      const row = (
        await f.admin.query("SELECT attempts FROM product.jobs WHERE id=$1", [
          job.id,
        ])
      ).rows[0];
      assert.equal(row.attempts, 2);
      const old = new Date(Date.now() - 48 * 3600 * 1000);
      await utimes(join(work, stale[0]), old, old);
      assert.equal(
        (await collectPrivateGarbage(f.worker, { mediaRoot: root })).temporary,
        1,
      );
      assert.deepEqual(await readdir(work), []);
    } finally {
      child?.kill();
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
test(
  "lost COMMIT acknowledgement keeps committed media and the same upload receipt recovers it",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "commit-ack-test-"));
    f.mediaRoot = root;
    try {
      let lost = false;
      const original = f.api;
      const faulty = {
        connect: async () => {
          const c = await original.connect();
          let wrote = false;
          return {
            release: (bad) => c.release(bad),
            query: async (...args) => {
              if (
                String(args[0]).startsWith("INSERT INTO product.media_assets")
              )
                wrote = true;
              const r = await c.query(...args);
              if (wrote && args[0] === "COMMIT" && !lost) {
                lost = true;
                throw Error("synthetic lost acknowledgement");
              }
              return r;
            },
          };
        },
      };
      const bytes = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=",
          "base64",
        ),
        options = {
          binary: bytes,
          headers: {
            "content-type": "image/png",
            "idempotency-key": randomUUID(),
          },
        };
      assert.equal(
        (
          await apiRequest(
            { ...f, api: faulty },
            "POST",
            "/api/v1/media",
            options,
          )
        ).status,
        500,
      );
      assert.equal(lost, true);
      const recovered = await apiRequest(f, "POST", "/api/v1/media", options);
      assert.equal(recovered.status, 201);
      const id = recovered.json().id;
      assert.equal(
        (await stat(join(root, "private", f.a.context.userId, id))).size,
        bytes.length,
      );
      assert.equal(
        (await readdir(join(root, "private", f.a.context.userId))).length,
        1,
      );
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
