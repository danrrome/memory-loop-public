import { readdir, readFile, lstat, mkdir, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { identityHash, RETAIN_DAYS } from "./deletion.mjs";
import { ProductApiError } from "../errors.mjs";
import { workerTx } from "../worker-queue.mjs";
import {
  withIdentityTransaction,
  setRequestOwner,
} from "../user-transaction.mjs";
const uuid = /^[0-9a-f-]{36}$/;
function valid(r) {
  return (
    r?.version === 1 &&
    uuid.test(r.user_id) &&
    uuid.test(r.request_id) &&
    uuid.test(r.subject) &&
    typeof r.issuer === "string" &&
    r.issuer.startsWith("https://") &&
    r.identity_hash === identityHash(r) &&
    Number.isFinite(Date.parse(r.requested_at)) &&
    Date.parse(r.retain_until) - Date.parse(r.requested_at) ===
      RETAIN_DAYS * 86400000
  );
}
export async function readLedgerRecord(root, name) {
  if (!isAbsolute(root || "") || !/^\w{64}\.json$/.test(name))
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const parent = await lstat(root);
  if (!parent.isDirectory() || parent.isSymbolicLink())
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const path = join(root, name),
    stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192)
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const record = JSON.parse(await readFile(path, "utf8"));
  if (!valid(record) || name !== record.identity_hash + ".json")
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  return record;
}
export async function rejectDeletedIdentity(identity, root) {
  if (!isAbsolute(root || ""))
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const parent = await lstat(root).catch(() => null);
  if (!parent?.isDirectory() || parent.isSymbolicLink())
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  try {
    await readLedgerRecord(root, identityHash(identity) + ".json");
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  throw new ProductApiError("ACCOUNT_UNAVAILABLE");
}
export async function ledgerRecords(root) {
  if (!isAbsolute(root || ""))
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const parent = await lstat(root).catch(() => null);
  if (!parent?.isDirectory() || parent.isSymbolicLink())
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const records = [];
  for (const name of await readdir(root)) {
    if (/^\.pending-[0-9a-f-]{36}$/.test(name)) continue;
    if (!/^[a-f0-9]{64}\.json$/.test(name))
      throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
    records.push(await readLedgerRecord(root, name));
  }
  return records;
}
export async function assertPrivacyRestoreReady(pool, { enabled, ledgerRoot }) {
  if (!enabled) return;
  for (const r of await ledgerRecords(ledgerRoot))
    await withIdentityTransaction(
      pool,
      { ...r, sessionId: r.request_id },
      async (c) => {
        await setRequestOwner(c, r.user_id);
        const row = (
          await c.query(
            "SELECT d.user_id,u.status FROM product.account_deletions d LEFT JOIN product.users u ON u.id=d.user_id WHERE d.identity_hash=$1",
            [r.identity_hash],
          )
        ).rows[0];
        if (!row || row.user_id !== r.user_id || row.status === "active")
          throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
      },
      { readOnly: true },
    );
}
export async function reconcileDeletionLedger(pool, { ledgerRoot, mediaRoot }) {
  let count = 0;
  for (const r of await ledgerRecords(ledgerRoot))
    await workerTx(
      pool,
      async (c) => {
        await setRequestOwner(c, r.user_id);
        const user = (
          await c.query(
            "SELECT status,auth_issuer,auth_subject FROM product.users WHERE id=$1",
            [r.user_id],
          )
        ).rows[0];
        const prior = (
          await c.query(
            "SELECT * FROM product.account_deletions WHERE identity_hash=$1",
            [r.identity_hash],
          )
        ).rows[0];
        const mediaReturned =
          prior?.completed_at &&
          mediaRoot &&
          (await lstat(join(mediaRoot, "private", r.user_id)).catch(
            () => null,
          ));
        if (prior && prior.user_id !== r.user_id)
          throw Error("Deletion ledger conflicts with restored account");
        if (prior && user && user.status !== "active" && !mediaReturned) return;
        if (
          user?.auth_subject &&
          (user.auth_subject !== r.subject || user.auth_issuer !== r.issuer)
        )
          throw Error("Deletion owner mismatch");
        await c.query(
          `INSERT INTO product.account_deletions(request_id,user_id,identity_hash,requested_at,retain_until) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(user_id) DO UPDATE SET collection_deleted_at=NULL,history_deleted_at=NULL,jobs_cancelled_at=NULL,files_deleted_at=NULL,provider_deleted_at=NULL,completed_at=NULL,error_code=NULL,next_attempt_at=now()`,
          [
            r.request_id,
            r.user_id,
            r.identity_hash,
            r.requested_at,
            r.retain_until,
          ],
        );
        if (!user)
          await c.query(
            "INSERT INTO product.users(id,status,auth_issuer,auth_subject) VALUES($1,'deleting',$2,$3)",
            [r.user_id, r.issuer, r.subject],
          );
        else
          await c.query(
            "UPDATE product.users SET status='deleting',auth_issuer=$2,auth_subject=$3 WHERE id=$1",
            [r.user_id, r.issuer, r.subject],
          );
        await c.query(
          "SELECT set_config('memory_loop.auth_issuer',$1,true),set_config('memory_loop.auth_subject',$2,true)",
          [r.issuer, r.subject],
        );
        await c.query(
          "UPDATE product.sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1",
          [r.user_id],
        );
        await c.query(
          "UPDATE product.client_sessions SET revoked_at=COALESCE(revoked_at,now()),vault=NULL WHERE user_id=$1",
          [r.user_id],
        );
        count++;
      },
      { accountLock: { userId: r.user_id, exclusive: true } },
    );
  return count;
}
export async function pruneDeletionLedger(
  pool,
  { ledgerRoot, now = new Date() },
) {
  let count = 0;
  for (const r of await ledgerRecords(ledgerRoot)) {
    if (Date.parse(r.retain_until) > now.getTime()) continue;
    const completed = await workerTx(
      pool,
      async (c) => {
        await setRequestOwner(c, r.user_id);
        const row = (
          await c.query(
            "SELECT completed_at FROM product.account_deletions WHERE user_id=$1",
            [r.user_id],
          )
        ).rows[0];
        if (!row?.completed_at) return false;
        await c.query(
          "DELETE FROM product.users WHERE id=$1 AND status='deleted'",
          [r.user_id],
        );
        await c.query(
          "DELETE FROM product.account_deletions WHERE user_id=$1",
          [r.user_id],
        );
        return true;
      },
      { accountLock: { userId: r.user_id, exclusive: true } },
    );
    if (completed) {
      await rm(join(ledgerRoot, r.identity_hash + ".json"));
      count++;
    }
  }
  return count;
}
