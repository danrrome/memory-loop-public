import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdtemp,
  rm,
  mkdir,
  writeFile,
  utimes,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  workerConfigured,
  workerFixture,
} from "./helpers/product-worker-fixture.mjs";
import { seedCollection } from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import {
  claimJob,
  beginExternalJob,
  recoverExpiredJobs,
} from "../src/product/worker-queue.mjs";
import { collectPrivateGarbage } from "../src/product/media-cleanup.mjs";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=",
  "base64",
);
test(
  "parallel requests share an owner budget; early cancellation releases it but an unknown external outcome retains it",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b),
        body = { kind: "image", note_id: a.note.id, expected_version: 1 };
      const jobs = await Promise.all(
        Array.from({ length: 5 }, () =>
          apiRequest(f, "POST", "/api/v1/jobs", { body }),
        ),
      );
      assert.equal(jobs.filter((r) => r.status === 202).length, 4);
      assert.equal(jobs.filter((r) => r.status === 429).length, 1);
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/generation-usage")).json()
          .remaining,
        0,
      );
      const id = jobs.find((r) => r.status === 202).json().id;
      await apiRequest(f, "DELETE", "/api/v1/jobs/" + id);
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/generation-usage")).json()
          .remaining,
        5,
      );
      const next = (
          await apiRequest(f, "POST", "/api/v1/jobs", { body })
        ).json(),
        now = new Date(Date.now() + 1000),
        claim = await claimJob(f.worker, {
          jobId: next.id,
          now,
          leaseMs: 1000,
        });
      await beginExternalJob(f.worker, claim, { now });
      await recoverExpiredJobs(f.worker, {
        jobId: next.id,
        now: new Date(now.getTime() + 2000),
      });
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/generation-usage")).json()
          .remaining,
        0,
      );
      assert.equal(
        (await apiRequest(f, "POST", "/api/v1/jobs", { body })).status,
        429,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/jobs", {
            token: "b",
            body: { ...body, note_id: b.note.id },
          })
        ).status,
        202,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "garbage collection retains linked and active assets, removes only old owned orphans and expired marked staging",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "media-gc-test-"));
    f.mediaRoot = root;
    try {
      const a = await seedCollection(f, f.a);
      const add = async () => {
        const r = await apiRequest(f, "POST", "/api/v1/media", {
          binary: png,
          headers: { "content-type": "image/png" },
        });
        assert.equal(r.status, 201);
        return r.json().id;
      };
      const linked = await add(),
        unused = await add(),
        active = await add(),
        fresh = await add(),
        old = new Date(Date.now() - 48 * 3600 * 1000),
        dir = join(root, "private", f.a.context.userId);
      await f.admin.query(
        "INSERT INTO product.note_media(user_id,note_id,asset_id,role) VALUES($1,$2,$3,'image')",
        [f.a.context.userId, a.note.id, linked],
      );
      await f.admin.query(
        "UPDATE product.media_assets SET created_at=$2 WHERE user_id=$1 AND id<>$3",
        [f.a.context.userId, old.toISOString(), fresh],
      );
      const job = randomUUID();
      await f.admin.query(
        "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,payload) VALUES($1,$2,'import',$3,$4)",
        [job, f.a.context.userId, randomUUID(), { asset_id: active }],
      );
      const orphan = randomUUID();
      await writeFile(join(dir, orphan), png);
      await utimes(join(dir, orphan), old, old);
      const outside = join(root, "outside");
      await writeFile(outside, "keep");
      const link = randomUUID();
      await symlink(outside, join(dir, link));
      const work = join(root, ".work", "memory-loop-apkg-ABC123");
      await mkdir(work, { recursive: true });
      await writeFile(
        join(work, ".job.json"),
        JSON.stringify({ jobId: randomUUID() }),
      );
      await utimes(work, old, old);
      const result = await collectPrivateGarbage(f.worker, { mediaRoot: root });
      assert.deepEqual(result, { assets: 1, orphans: 1, temporary: 1 });
      for (const id of [linked, active, fresh])
        assert.equal((await stat(join(dir, id))).isFile(), true);
      for (const id of [unused, orphan])
        await assert.rejects(stat(join(dir, id)), { code: "ENOENT" });
      assert.equal((await stat(outside)).size, 4);
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
