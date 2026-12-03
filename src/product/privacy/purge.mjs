import { workerTx } from "../worker-queue.mjs";
import { setRequestOwner } from "../user-transaction.mjs";
import { uuidId } from "../http.mjs";
import { ProductApiError } from "../errors.mjs";
export function deletionTx(pool, userId, action) {
  uuidId(userId);
  return workerTx(
    pool,
    async (c) => {
      await setRequestOwner(c, userId);
      const user = (
        await c.query(
          "SELECT id,status FROM product.users WHERE id=$1 AND status IN ('deleting','deleted') FOR SHARE",
          [userId],
        )
      ).rows[0];
      const request = (
        await c.query(
          "SELECT * FROM product.account_deletions WHERE user_id=$1 FOR UPDATE",
          [userId],
        )
      ).rows[0];
      if (!user || !request) throw new ProductApiError("FORBIDDEN");
      return action(c, request);
    },
    { accountLock: { userId, exclusive: true } },
  );
}
export async function purgeCollection(pool, userId) {
  return deletionTx(pool, userId, async (c, request) => {
    if (request.collection_deleted_at) return { already_done: true };
    // Reviews linked to cards cascade; durable statistics are removed in the history phase.
    for (const table of [
      "note_batches",
      "starter_installations",
      "starter_items",
      "notes",
      "decks",
      "templates",
      "anki_import_receipts",
      "legacy_imports",
      "legacy_auxiliary",
    ])
      await c.query(`DELETE FROM product.${table} WHERE user_id=$1`, [userId]);
    await c.query(
      "UPDATE product.account_deletions SET collection_deleted_at=now(),error_code=NULL WHERE user_id=$1",
      [userId],
    );
    return { already_done: false };
  });
}
export async function purgeHistory(pool, userId) {
  return deletionTx(pool, userId, async (c, request) => {
    if (request.history_deleted_at) return { already_done: true };
    for (const table of [
      "statistics_events",
      "review_log",
      "review_receipts",
      "mutation_receipts",
      "generation_usage",
    ])
      await c.query(`DELETE FROM product.${table} WHERE user_id=$1`, [userId]);
    await c.query(
      "UPDATE product.account_deletions SET history_deleted_at=now(),error_code=NULL WHERE user_id=$1",
      [userId],
    );
    return { already_done: false };
  });
}
export async function cancelAccountJobs(pool, userId) {
  return deletionTx(pool, userId, async (c, request) => {
    await c.query(
      "UPDATE product.jobs SET status=CASE WHEN status IN ('queued','running') THEN 'cancelled' ELSE status END,cancel_requested_at=COALESCE(cancel_requested_at,now()),lease_token=NULL,lease_until=NULL,payload='{}',result='{}',updated_at=now() WHERE user_id=$1",
      [userId],
    );
    await c.query(
      "UPDATE product.account_deletions SET jobs_cancelled_at=COALESCE(jobs_cancelled_at,now()),error_code=NULL WHERE user_id=$1",
      [userId],
    );
    return { already_done: !!request.jobs_cancelled_at };
  });
}
