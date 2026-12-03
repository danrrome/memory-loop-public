import { needsAi, requireAiConsent } from "./privacy/consent.mjs";
import { acquireAccountFiles } from "./privacy/file-lock.mjs";
import { randomUUID } from "node:crypto";
import { withProductTransaction } from "./database.mjs";
import { assertWorkerRole } from "./worker-role.mjs";
import { setRequestOwner } from "./user-transaction.mjs";
import { recordGenerationUsage } from "./generation-budget.mjs";
export class JobFailure extends Error {
  constructor(code, retryable = false) {
    super("Background operation failed.");
    this.code = code;
    this.retryable = retryable;
  }
}
const safeCode = (error) =>
  /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code || "") ? error.code : "JOB_FAILED";
export async function workerTx(pool, action, options) {
  return withProductTransaction(
    pool,
    async (c) => {
      await assertWorkerRole(c);
      await setRequestOwner(c, "");
      return action(c);
    },
    options,
  );
}
export async function recoverExpiredJobs(
  pool,
  { jobId = null, now = new Date() } = {},
) {
  return workerTx(pool, async (c) => {
    const { rows } = await c.query(
      "SELECT j.*,u.status AS user_status FROM product.jobs j JOIN product.users u ON u.id=j.user_id WHERE j.status='running' AND(j.lease_until IS NULL OR j.lease_until<=$1) AND($2::uuid IS NULL OR j.id=$2) ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 100",
      [now.toISOString(), jobId],
    );
    for (const job of rows) {
      const cancelled = job.cancel_requested_at || job.user_status !== "active",
        unknown = !!job.external_started_at,
        status = cancelled
          ? "cancelled"
          : unknown || job.attempts >= job.max_attempts
            ? "failed"
            : "queued",
        code = cancelled
          ? "CANCELLED"
          : unknown
            ? "OUTCOME_UNKNOWN"
            : status === "failed"
              ? "RETRY_EXHAUSTED"
              : "WORKER_RESTARTED";
      await c.query(
        "UPDATE product.jobs SET status=$2,error_code=$3,lease_token=NULL,lease_until=NULL,available_at=$4,updated_at=$5,completed_at=CASE WHEN $2='queued' THEN NULL ELSE $5::timestamptz END WHERE id=$1",
        [
          job.id,
          status,
          code,
          new Date(
            now.getTime() + Math.min(30000, 1000 * 2 ** job.attempts),
          ).toISOString(),
          now.toISOString(),
        ],
      );
      if(status==='failed' && job.note_id && (job.payload?.batch_id || job.payload?.capture)){
        await setRequestOwner(c,job.user_id);
        await c.query("UPDATE product.notes SET inactive_reason=$3 WHERE user_id=$1 AND id=$2 AND inactive_reason<>''",[job.user_id,job.note_id,code]);
      }
    }
    return rows.length;
  });
}
export async function claimJob(
  pool,
  { jobId = null, now = new Date(), leaseMs = 60000 } = {},
) {
  await recoverExpiredJobs(pool, { jobId, now });
  return workerTx(pool, async (c) => {
    const {
      rows: [job],
    } = await c.query(
      "SELECT j.* FROM product.jobs j JOIN product.users u ON u.id=j.user_id WHERE j.status='queued' AND j.cancel_requested_at IS NULL AND j.attempts<j.max_attempts AND j.available_at<=$1 AND u.status='active' AND($2::uuid IS NULL OR j.id=$2) ORDER BY j.created_at,j.id FOR UPDATE OF j SKIP LOCKED LIMIT 1",
      [now.toISOString(), jobId],
    );
    if (!job) return null;
    const {
      rows: [claimed],
    } = await c.query(
      "UPDATE product.jobs SET status='running',attempts=attempts+1,lease_token=$2,lease_until=$3,progress=5,error_code=NULL,updated_at=$4 WHERE id=$1 RETURNING *",
      [
        job.id,
        randomUUID(),
        new Date(now.getTime() + leaseMs).toISOString(),
        now.toISOString(),
      ],
    );
    return claimed;
  });
}
async function verifyClaim(c, claim, now, lock = false) {
  const {
    rows: [job],
  } = await c.query(
    `SELECT * FROM product.jobs WHERE id=$1 AND user_id=$2 AND lease_token=$3 AND status='running' ${lock ? "FOR UPDATE" : ""}`,
    [claim.id, claim.user_id, claim.lease_token],
  );
  if (!job || !job.lease_until || new Date(job.lease_until) <= now)
    throw new JobFailure("LEASE_LOST");
  const {
    rows: [user],
  } = await c.query("SELECT status FROM product.users WHERE id=$1", [
    job.user_id,
  ]);
  if (job.cancel_requested_at || user?.status !== "active")
    throw new JobFailure("CANCELLED");
  await setRequestOwner(c, job.user_id);
  if (needsAi(job)) await requireAiConsent(c, { userId: job.user_id });
  return job;
}
export async function readForJob(
  pool,
  claim,
  action,
  { now = new Date() } = {},
) {
  // Read-only snapshots must not hold the lifecycle gate during long exports.
  // External dispatch and apply recheck the current account under their own gate.
  return workerTx(
    pool,
    async (c) => {
      const job = await verifyClaim(c, claim, now);
      return action(c, { userId: job.user_id }, job);
    },
    {
      readOnly: true,
    },
  );
}
export async function heartbeatJob(
  pool,
  claim,
  { now = new Date(), leaseMs = 60000, progress } = {},
) {
  return workerTx(pool, async (c) => {
    const {
      rows: [job],
    } = await c.query(
      "UPDATE product.jobs SET lease_until=$4,progress=COALESCE($5,progress),updated_at=$6 WHERE id=$1 AND user_id=$2 AND lease_token=$3 AND status='running' AND lease_until>$6 RETURNING cancel_requested_at",
      [
        claim.id,
        claim.user_id,
        claim.lease_token,
        new Date(now.getTime() + leaseMs).toISOString(),
        progress,
        now.toISOString(),
      ],
    );
    return !!job && !job.cancel_requested_at;
  });
}
export async function beginExternalJob(pool, claim, { now = new Date() } = {}) {
  return workerTx(
    pool,
    async (c) => {
      const job = await verifyClaim(c, claim, now, true);
      await c.query(
        "UPDATE product.jobs SET external_started_at=COALESCE(external_started_at,$2),updated_at=$2 WHERE id=$1",
        [job.id, now.toISOString()],
      );
    },
    { accountLock: { userId: claim.user_id, exclusive: false } },
  );
}
export async function completeJob(
  pool,
  claim,
  apply,
  { now = new Date() } = {},
) {
  return workerTx(
    pool,
    async (c) => {
      const job = await verifyClaim(c, claim, now, true),
        result = await apply(c, { userId: job.user_id }, job);
      await c.query(
        "UPDATE product.jobs SET status='completed',progress=100,result=$2,error_code=NULL,lease_token=NULL,lease_until=NULL,completed_at=$3,updated_at=$3 WHERE id=$1",
        [job.id, result || {}, now.toISOString()],
      );
      return result;
    },
    { accountLock: { userId: claim.user_id, exclusive: false } },
  );
}
export async function failJob(pool, claim, error, { now = new Date() } = {}) {
  return workerTx(pool, async (c) => {
    const {
      rows: [job],
    } = await c.query(
      "SELECT * FROM product.jobs WHERE id=$1 AND user_id=$2 AND lease_token=$3 AND status='running' AND lease_until>$4 FOR UPDATE",
      [claim.id, claim.user_id, claim.lease_token, now.toISOString()],
    );
    if (!job) return false;
    const cancelled = !!job.cancel_requested_at || error?.code === "CANCELLED",
      retry =
        !cancelled &&
        !job.external_started_at &&
        error?.retryable &&
        job.attempts < job.max_attempts,
      status = cancelled ? "cancelled" : retry ? "queued" : "failed";
    await c.query(
      "UPDATE product.jobs SET status=$2,error_code=$3,lease_token=NULL,lease_until=NULL,available_at=$4,updated_at=$5,completed_at=CASE WHEN $2='queued' THEN NULL ELSE $5::timestamptz END WHERE id=$1",
      [
        job.id,
        status,
        cancelled ? "CANCELLED" : safeCode(error),
        new Date(
          now.getTime() + Math.min(30000, 1000 * 2 ** job.attempts),
        ).toISOString(),
        now.toISOString(),
      ],
    );
    if((job.payload?.batch_id || job.payload?.capture) && job.note_id && status!=='queued') {
      await setRequestOwner(c,job.user_id);
      await c.query("UPDATE product.notes SET inactive_reason=$3 WHERE user_id=$1 AND id=$2 AND inactive_reason<>'' AND (inactive_reason IN('QUEUED','PROCESSING','GENERATING_AUDIO','GENERATING_IMAGE') OR $4='dictionary')",[job.user_id,job.note_id,safeCode(error),job.kind]);
    }
    if(safeCode(error)==='AI_CREDITS_EXHAUSTED') {
      // Persist the stop: a systemd restart must not spend again. Only an explicit
      // batch resume can make these jobs eligible after the user funds the account.
      await c.query("UPDATE product.jobs SET available_at='infinity' WHERE user_id=$1 AND status='queued' AND (kind IN('image','audio') OR payload->>'mode'='ai')",[job.user_id]);
    }
    return status;
  });
}
export async function runWorkerOnce(
  pool,
  {
    handlers,
    jobId = null,
    clock = () => new Date(),
    leaseMs = 60000,
    heartbeatMs = 10000,
  } = {},
) {
  const claim = await claimJob(pool, { jobId, now: clock(), leaseMs });
  if (!claim) return { claimed: false };
  const controller = new AbortController(),
    effects = [],
    cleanups = [];
  let pulse = Promise.resolve(),
    timer,
    prepared,
    releaseFiles;
  const context = {
    job: claim,
    signal: controller.signal,
    read: (action) => readForJob(pool, claim, action, { now: clock() }),
    beginExternal: () => beginExternalJob(pool, claim, { now: clock() }),
    recordUsage: (usage) =>
      workerTx(pool, async (c) => {
        await verifyClaim(c, claim, clock(), true);
        await recordGenerationUsage(
          c,
          { userId: claim.user_id },
          claim.id,
          usage,
        );
      }),
    progress: (value) =>
      heartbeatJob(pool, claim, { now: clock(), leaseMs, progress: value }),
    cleanup: (fn) => cleanups.push(fn),
  };
  try {
    const handler = handlers?.[claim.kind];
    if (!handler) throw new JobFailure("UNSUPPORTED_JOB");
    timer = setInterval(() => {
      pulse = pulse
        .then(async () => {
          if (!(await heartbeatJob(pool, claim, { now: clock(), leaseMs })))
            controller.abort(new JobFailure("LEASE_LOST", true));
        })
        .catch(() =>
          controller.abort(new JobFailure("WORKER_UNAVAILABLE", true)),
        );
    }, heartbeatMs);
    timer.unref?.();
    releaseFiles = await acquireAccountFiles(pool, claim.user_id);
    await context.read(async () => {});
    prepared = await handler.prepare(context);
    clearInterval(timer);
    await pulse;
    if (controller.signal.aborted)
      throw controller.signal.reason || new JobFailure("CANCELLED");
    const result = await completeJob(
      pool,
      claim,
      (c, u, job) =>
        handler.apply(c, u, prepared, {
          job,
          effects,
          signal: controller.signal,
        }),
      { now: clock() },
    );
    return { claimed: true, id: claim.id, status: "completed", result };
  } catch (error) {
    if (["insufficient_quota","VOCABULARY_PROVIDER_CREDITS"].includes(error?.code) || error?.error?.code === "insufficient_quota") error = new JobFailure("AI_CREDITS_EXHAUSTED");
    // Only the idempotent import may replay known transient infrastructure failures.
    // Never turn a lost COMMIT acknowledgement into a rollback/file deletion.
    if (
      claim.kind === "import" &&
      !error?.commitUncertain &&
      [
        "40001",
        "40P01",
        "53300",
        "57P01",
        "08000",
        "08003",
        "08006",
        "EIO",
        "EAGAIN",
        "EBUSY",
        "ETIMEDOUT",
        "ECONNRESET",
      ].includes(error?.code)
    )
      error = new JobFailure("TEMPORARY_FAILURE", true);
    if (
      controller.signal.aborted &&
      controller.signal.reason instanceof JobFailure
    )
      error = controller.signal.reason;
    if (!error?.commitUncertain)
      for (const cleanup of effects) await cleanup().catch(() => {});
    const status = await failJob(pool, claim, error, { now: clock() }).catch(
      () => false,
    );
    return {
      claimed: true,
      id: claim.id,
      status: status || "unknown",
      error_code: safeCode(error),
    };
  } finally {
    clearInterval(timer);
    controller.abort();
    await pulse;
    for (const cleanup of cleanups.reverse()) await cleanup().catch(() => {});
    await releaseFiles?.();
  }
}
