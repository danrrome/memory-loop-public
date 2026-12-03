import { installPack } from "../src/product/starter/install.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";
import { samplePack } from "./helpers/product-starter-pack.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  cardFixture,
  virtualApi,
  virtualFetch,
} from "./helpers/product-card-fixture.mjs";
import {
  configureProductWorkerRole,
  createProductWorkerPool,
} from "../src/product/worker-role.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
import { exportHandler } from "../src/product/privacy/exports.mjs";
test(
  "owner export includes linked media and durable history, excludes credentials and expires",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const h = await cardFixture(),
      dir = await mkdtemp(join(tmpdir(), "ml-export-check-"));
    let worker;
    try {
      await configureProductWorkerRole(
        h.f.admin,
        process.env.PRODUCT_WORKER_TEST_ROLE,
      );
      const db = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
      db.username = process.env.PRODUCT_WORKER_TEST_ROLE;
      worker = createProductWorkerPool({
        ...process.env,
        PRODUCT_WORKER_DATABASE_URL: db.toString(),
      });
      await withUserTransaction(h.f.api, h.f.a.context, (c) =>
        installPack(c, h.f.a.context, samplePack(), { now: new Date() }),
      );
      for (const [owner, marker] of [[h.f.a.profile.id,'owner-history'],[h.f.b.profile.id,'other-history']])
        await h.f.admin.query('INSERT INTO product.legacy_auxiliary(user_id,source_table,records) VALUES($1,$2,$3)', [owner,'typing_review_receipts',JSON.stringify([{marker}])]);
      const headers = {
        Authorization: "Bearer " + h.tokens[0],
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      };
      const created = await fetch(h.base + "/account/exports", {
        method: "POST",
        headers,
        body: "{}",
      });
      assert.equal(created.status, 202);
      const job = await created.json();
      const replay = await fetch(h.base + "/account/exports", {
        method: "POST",
        headers,
        body: "{}",
      });
      assert.equal((await replay.json()).id, job.id);
      const done = await runWorkerOnce(worker, {
        jobId: job.id,
        handlers: { export: exportHandler({ mediaRoot: h.mediaRoot }) },
      });
      assert.equal(done.status, "completed", JSON.stringify(done));
      const url =
        h.base + "/account/exports/" + done.result.export_id + "/content";
      assert.equal((await fetch(url)).status, 401);
      assert.equal(
        (
          await fetch(url, {
            headers: { Authorization: "Bearer " + h.tokens[2] },
          })
        ).status,
        404,
      );
      const response = await fetch(url, { headers });
      assert.equal(response.status, 200);
      const path = join(dir, "export.zip");
      await writeFile(path, Buffer.from(await response.arrayBuffer()));
      const extracted = JSON.parse(
        execFileSync(
          "python3",
          [
            "-c",
            "import zipfile,json,sys; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({'manifest':json.loads(z.read('manifest.json')),'notes':z.read('data/notes.ndjson').decode(),'auxiliary':z.read('data/legacy_auxiliary.ndjson').decode(),'files':z.namelist()}))",
            path,
          ],
          { encoding: "utf8" },
        ),
      );
      assert.match(extracted.notes, /frustrate/);
      assert.doesNotMatch(extracted.notes, /other-word/);
      assert.ok(extracted.manifest.media.length >= 2);
      assert.ok(extracted.files.includes("data/statistics_events.ndjson"));
      assert.equal(extracted.manifest.tables.starter_installations.records, 1);
      assert.equal(extracted.manifest.tables.starter_items.records, 1);
      assert.equal(extracted.manifest.tables.legacy_auxiliary.records, 1);
      assert.match(extracted.auxiliary, /owner-history/);
      assert.doesNotMatch(extracted.auxiliary, /other-history/);
      assert.ok(!extracted.files.some((s) => /sessions|users|jobs/.test(s)));
      await h.f.admin.query(
        "UPDATE product.account_exports SET expires_at=now()-interval '1 second' WHERE id=$1",
        [done.result.export_id],
      );
      assert.equal((await fetch(url, { headers })).status, 404);
    } finally {
      await worker?.end();
      await h.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test(
  "concurrent export requests admit only one active job",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const { deletionFixture } =
        await import("./helpers/product-deletion-fixture.mjs"),
      { withUserTransaction } =
        await import("../src/product/user-transaction.mjs"),
      { createExport } = await import("../src/product/privacy/exports.mjs");
    const f = await deletionFixture();
    try {
      const create = () =>
        withUserTransaction(f.api, f.a.context, (c) =>
          createExport(c, f.a.context, {
            body: {},
            key: randomUUID(),
            mediaRoot: f.root,
          }),
        );
      const results = await Promise.allSettled([create(), create()]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        results.find((r) => r.status === "rejected").reason.code,
        "RATE_LIMITED",
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.jobs WHERE user_id=$1 AND kind='export'",
            [f.a.profile.id],
          )
        ).rows[0].n,
        1,
      );
    } finally {
      await f.close();
    }
  },
);
