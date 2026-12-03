import {
  deletionTx,
  purgeCollection,
  purgeHistory,
  cancelAccountJobs,
} from "./purge.mjs";
import { purgeFiles } from "./files.mjs";
import { workerTx } from "../worker-queue.mjs";
export async function processAccountDeletion(
  pool,
  userId,
  { mediaRoot, deleteProvider },
) {
  try {
    await cancelAccountJobs(pool, userId);
    await purgeCollection(pool, userId);
    await purgeHistory(pool, userId);
    await purgeFiles(pool, userId, { mediaRoot });
    await deletionTx(pool, userId, async (c, r) => {
      if (r.completed_at) return;
      const user = (
        await c.query(
          "SELECT auth_issuer,auth_subject FROM product.users WHERE id=$1",
          [userId],
        )
      ).rows[0];
      if (!r.provider_deleted_at) {
        if (typeof deleteProvider !== "function")
          throw Error("Deletion provider unavailable");
        await deleteProvider(user);
        await c.query(
          "UPDATE product.account_deletions SET provider_deleted_at=now() WHERE user_id=$1",
          [userId],
        );
      }
      for (const table of [
        "profiles",
        "user_settings",
        "deletion_challenges",
        "sessions",
        "client_sessions",
      ])
        await c.query(`DELETE FROM product.${table} WHERE user_id=$1`, [
          userId,
        ]);
      await c.query(
        "UPDATE product.users SET status='deleted',auth_issuer=NULL,auth_subject=NULL WHERE id=$1",
        [userId],
      );
      await c.query(
        "UPDATE product.account_deletions SET completed_at=now(),error_code=NULL WHERE user_id=$1",
        [userId],
      );
    });
    return { user_id: userId, status: "completed" };
  } catch (error) {
    await workerTx(pool, async (c) => {
      await c.query(
        "UPDATE product.account_deletions SET attempts=attempts+1,error_code=$2,next_attempt_at=now()+least(3600,power(2,least(attempts+1,12))) * interval '1 second' WHERE user_id=$1 AND completed_at IS NULL",
        [
          userId,
          ["DELETE_PROVIDER_UNAVAILABLE", "DELETE_PROVIDER_MISMATCH"].includes(
            error.code,
          )
            ? error.code
            : "DELETE_RETRY_REQUIRED",
        ],
      );
    });
    return { user_id: userId, status: "pending" };
  }
}
export async function processNextDeletion(pool, options) {
  const row = await workerTx(
    pool,
    async (c) =>
      (
        await c.query(
          "SELECT user_id FROM product.account_deletions WHERE completed_at IS NULL AND next_attempt_at<=now() ORDER BY requested_at LIMIT 1",
        )
      ).rows[0],
    { readOnly: true },
  );
  return row ? processAccountDeletion(pool, row.user_id, options) : null;
}
