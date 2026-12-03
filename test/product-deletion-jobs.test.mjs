import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { deletionFixture } from "./helpers/product-deletion-fixture.mjs";
import { cancelAccountJobs } from "../src/product/privacy/purge.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
test(
  "deletion during preparation cancels jobs and prevents a late generation from saving",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    let release, running;
    try {
      const id = randomUUID();
      await f.admin.query(
        "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,payload,available_at) VALUES($1,$2,'image',$1,$3,now()-interval '1 second')",
        [id, f.a.profile.id, { word: "private draft" }],
      );
      let ready;
      const entered = new Promise((r) => (ready = r)),
        hold = new Promise((r) => (release = r));
      let applied = false;
      running = runWorkerOnce(f.worker, {
        jobId: id,
        heartbeatMs: 20,
        handlers: {
          image: {
            async prepare(ctx) {
              return ctx.read(async () => {
                ready();
                await hold;
                return {};
              });
            },
            async apply() {
              applied = true;
              return {};
            },
          },
        },
      });
      await Promise.race([
        entered,
        running.then((r) => assert.fail(JSON.stringify(r))),
      ]);
      await f.request();
      await cancelAccountJobs(f.worker, f.a.profile.id);
      release();
      await running;
      assert.equal(applied, false);
      const row = (
        await f.admin.query(
          "SELECT status,payload,result FROM product.jobs WHERE id=$1",
          [id],
        )
      ).rows[0];
      assert.equal(row.status, "cancelled");
      assert.deepEqual(row.payload, {});
      assert.deepEqual(row.result, {});
      assert.equal(
        (await runWorkerOnce(f.worker, { jobId: id, handlers: {} })).claimed,
        false,
      );
    } finally {
      release?.();
      await running?.catch(() => {});
      await f.close();
    }
  },
);
test(
  "deletion during a real prepared Anki import removes staging and never applies imported notes",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    let release, running, removing;
    try {
      const { syntheticApkg } = await import("./helpers/anki-fixture.mjs"),
        { uploadMedia } = await import("../src/product/media.mjs"),
        { createImportJob } = await import("../src/product/jobs.mjs"),
        { withUserTransaction } =
          await import("../src/product/user-transaction.mjs"),
        { ankiImportHandler } = await import("../src/product/anki-import.mjs"),
        { processAccountDeletion } =
          await import("../src/product/privacy/processor.mjs"),
        { readdir } = await import("node:fs/promises"),
        { join } = await import("node:path");
      const bytes = await syntheticApkg(f.root, "legacy");
      const asset = await withUserTransaction(f.api, f.a.context, (c) =>
        uploadMedia(c, f.a.context, {
          upload: { bytes, mime: "application/zip" },
          mediaRoot: f.root,
          effects: [],
        }),
      );
      const job = await withUserTransaction(f.api, f.a.context, (c) =>
        createImportJob(c, f.a.context, {
          key: randomUUID(),
          body: {
            deck_id: String(f.collections.a.deck.id),
            asset_id: asset.id,
          },
        }),
      );
      const handler = ankiImportHandler({ mediaRoot: f.root });
      let ready,
        applied = false;
      const entered = new Promise((r) => (ready = r)),
        hold = new Promise((r) => (release = r));
      running = runWorkerOnce(f.worker, {
        jobId: job.id,
        clock: () => new Date(Date.now() + 100),
        handlers: {
          import: {
            async prepare(ctx) {
              const p = await handler.prepare(ctx);
              ready();
              await hold;
              return p;
            },
            async apply(...args) {
              applied = true;
              return handler.apply(...args);
            },
          },
        },
      });
      await Promise.race([
        entered,
        running.then((r) => assert.fail(JSON.stringify(r))),
      ]);
      await f.request();
      removing = processAccountDeletion(f.worker, f.a.profile.id, {
        mediaRoot: f.root,
        deleteProvider: async () => {},
      });
      release();
      await running;
      assert.equal((await removing).status, "completed");
      assert.equal(applied, false);
      assert.deepEqual(await readdir(join(f.root, ".work")), []);
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.notes WHERE user_id=$1",
            [f.a.profile.id],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.notes WHERE user_id=$1",
            [f.b.profile.id],
          )
        ).rows[0].n,
        1,
      );
    } finally {
      release?.();
      await running?.catch(() => {});
      await removing?.catch(() => {});
      await f.close();
    }
  },
);
