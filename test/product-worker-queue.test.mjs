import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  workerConfigured,
  workerFixture,
} from "./helpers/product-worker-fixture.mjs";
import { seedCollection } from "./helpers/product-isolation-fixture.mjs";
import {
  claimJob,
  completeJob,
  readForJob,
  beginExternalJob,
  recoverExpiredJobs,
  runWorkerOnce,
  JobFailure,
} from "../src/product/worker-queue.mjs";
const add = async (f, kind = "import", max = 3) => {
  const id = randomUUID();
  await f.admin.query(
    "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,max_attempts,available_at) VALUES($1,$2,$3,$4,$5,now()-interval '1 hour')",
    [id, f.a.context.userId, kind, randomUUID(), max],
  );
  return id;
};
test(
  "a separate unprivileged worker claims a job once, writes only its owner, and clears connection ownership",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b),
        id = await add(f);
      await assert.rejects(claimJob(f.api, { jobId: id }), {
        code: "WORKER_ROLE_REQUIRED",
      });
      const claims = await Promise.all([
        claimJob(f.worker, { jobId: id }),
        claimJob(f.worker, { jobId: id }),
      ]);
      assert.equal(claims.filter(Boolean).length, 1);
      const claim = claims.find(Boolean);
      const notes = await readForJob(f.worker, claim, (c) =>
        c.query("SELECT id::text FROM product.notes"),
      );
      assert.deepEqual(
        notes.rows.map((n) => n.id),
        [String(a.note.id)],
      );
      assert.equal(
        (await f.worker.query("SELECT id FROM product.notes")).rowCount,
        0,
      );
      await completeJob(f.worker, claim, async (c, owner) => {
        assert.equal(owner.userId, f.a.context.userId);
        assert.equal(
          (
            await c.query(
              "UPDATE product.notes SET word='foreign' WHERE id=$1",
              [b.note.id],
            )
          ).rowCount,
          0,
        );
        return { ok: true };
      });
      await assert.rejects(
        completeJob(f.worker, claim, async () => ({ twice: true })),
        { code: "LEASE_LOST" },
      );
      assert.equal(
        (
          await f.admin.query("SELECT status FROM product.jobs WHERE id=$1", [
            id,
          ])
        ).rows[0].status,
        "completed",
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "expired leases are fenced and retried, while an unknown external outcome is not billed automatically again",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture();
    try {
      const now = new Date(Date.now() + 1000),
        id = await add(f),
        old = await claimJob(f.worker, { jobId: id, now, leaseMs: 1000 });
      await recoverExpiredJobs(f.worker, {
        jobId: id,
        now: new Date(now.getTime() + 1001),
      });
      const current = await claimJob(f.worker, {
        jobId: id,
        now: new Date(now.getTime() + 10000),
      });
      assert.equal(current.attempts, 2);
      assert.notEqual(current.lease_token, old.lease_token);
      await assert.rejects(
        completeJob(f.worker, old, async () => ({}), {
          now: new Date(now.getTime() + 10000),
        }),
        { code: "LEASE_LOST" },
      );
      await completeJob(f.worker, current, async () => ({}), {
        now: new Date(now.getTime() + 10000),
      });
      const paid = await add(f, "image"),
        claim = await claimJob(f.worker, { jobId: paid, now, leaseMs: 1000 });
      await beginExternalJob(f.worker, claim, { now });
      await recoverExpiredJobs(f.worker, {
        jobId: paid,
        now: new Date(now.getTime() + 1001),
      });
      const row = (
        await f.admin.query(
          "SELECT status,error_code FROM product.jobs WHERE id=$1",
          [paid],
        )
      ).rows[0];
      assert.deepEqual(row, {
        status: "failed",
        error_code: "OUTCOME_UNKNOWN",
      });
      assert.equal(
        await claimJob(f.worker, {
          jobId: paid,
          now: new Date(now.getTime() + 10000),
        }),
        null,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "temporary errors are bounded and failed finalization rolls back domain changes",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture();
    try {
      const a = await seedCollection(f, f.a),
        id = await add(f, "import", 2);
      let now = new Date(Date.now() + 1000),
        calls = 0;
      const handlers = {
        import: {
          prepare: async () => ({}),
          apply: async (c) => {
            calls++;
            await c.query(
              "UPDATE product.notes SET word='should rollback' WHERE id=$1",
              [a.note.id],
            );
            throw Object.assign(new Error("synthetic temporary disk failure"), {
              code: "EIO",
            });
          },
        },
      };
      assert.equal(
        (
          await runWorkerOnce(f.worker, {
            jobId: id,
            handlers,
            clock: () => now,
          })
        ).status,
        "queued",
      );
      now = new Date(now.getTime() + 10000);
      assert.equal(
        (
          await runWorkerOnce(f.worker, {
            jobId: id,
            handlers,
            clock: () => now,
          })
        ).status,
        "failed",
      );
      assert.equal(calls, 2);
      assert.equal(
        (
          await f.admin.query("SELECT word FROM product.notes WHERE id=$1", [
            a.note.id,
          ])
        ).rows[0].word,
        "example",
      );
    } finally {
      await f.close();
    }
  },
);
