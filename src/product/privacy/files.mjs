import { lstat, readdir, readFile, rm, unlink } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { uuidId } from "../http.mjs";
import { deletionTx } from "./purge.mjs";
import { acquireAccountFiles } from "./file-lock.mjs";
import { workerTx } from "../worker-queue.mjs";
import { setRequestOwner } from "../user-transaction.mjs";
const uuid = /^[0-9a-f-]{36}$/;
async function directory(path) {
  try {
    const s = await lstat(path);
    if (!s.isDirectory() || s.isSymbolicLink())
      throw Error("Unsafe private directory");
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
async function rootCheck(root) {
  if (!isAbsolute(root || "") || !(await directory(root)))
    throw Error("Private root unavailable");
}
async function removeOwned(root, kind, owner) {
  uuidId(owner);
  const parent = join(root, kind);
  if (!(await directory(parent))) return;
  const path = join(parent, owner);
  if (await directory(path)) await rm(path, { recursive: true, force: true });
}
export async function purgeFiles(pool, userId, { mediaRoot }) {
  await rootCheck(mediaRoot);
  const release = await acquireAccountFiles(pool, userId, true);
  try {
    return await deletionTx(pool, userId, async (c, request) => {
      const ids = new Set(
        (
          await c.query("SELECT id::text FROM product.jobs WHERE user_id=$1", [
            userId,
          ])
        ).rows.map((r) => r.id),
      );
      for (const kind of ["private", "exports"])
        await removeOwned(mediaRoot, kind, userId);
      const work = join(mediaRoot, ".work");
      if (await directory(work))
        for (const name of await readdir(work)) {
          if (!/^memory-loop-apkg-[a-z0-9]{6}$/i.test(name)) continue;
          const path = join(work, name);
          if (!(await directory(path))) continue;
          const markerPath = join(path, ".job.json");
          const stat = await lstat(markerPath).catch(() => null);
          if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > 1000)
            continue;
          let marker;
          try {
            marker = JSON.parse(await readFile(markerPath, "utf8"));
          } catch {
            continue;
          }
          if (ids.has(marker.jobId))
            await rm(path, { recursive: true, force: true });
        }
      for (const table of [
        "note_media",
        "media_assets",
        "account_exports",
        "jobs",
        "client_sessions",
        "sessions",
        "deletion_challenges",
      ])
        await c.query(`DELETE FROM product.${table} WHERE user_id=$1`, [
          userId,
        ]);
      await c.query(
        "UPDATE product.account_deletions SET files_deleted_at=now(),error_code=NULL WHERE user_id=$1",
        [userId],
      );
      return { already_done: !!request.files_deleted_at };
    });
  } finally {
    await release();
  }
}
export async function collectExportGarbage(
  pool,
  { mediaRoot, now = new Date() },
) {
  await rootCheck(mediaRoot);
  const root = join(mediaRoot, "exports");
  if (!(await directory(root))) return 0;
  let count = 0;
  for (const owner of (await readdir(root)).filter((s) => uuid.test(s))) {
    const release = await acquireAccountFiles(pool, owner, true);
    try {
      const dir = join(root, owner);
      if (!(await directory(dir))) continue;
      await workerTx(pool, async (c) => {
        await setRequestOwner(c, owner);
        const rows = (
          await c.query(
            "SELECT id,expires_at FROM product.account_exports WHERE user_id=$1",
            [owner],
          )
        ).rows;
        const byId = new Map(rows.map((e) => [e.id, e]));
        for (const name of await readdir(dir)) {
          if (/^\.work-[a-z0-9]{6}$/i.test(name)) {
            const path = join(dir, name),
              s = await lstat(path);
            if (
              s.isDirectory() &&
              !s.isSymbolicLink() &&
              s.mtimeMs < now.getTime() - 86400000
            )
              await rm(path, { recursive: true, force: true });
            continue;
          }
          if (/^[0-9a-f-]{36}\.zip$/.test(name)) {
            const path = join(dir, name),
              s = await lstat(path);
            if (!s.isFile() || s.isSymbolicLink()) continue;
            const row = byId.get(name.slice(0, -4));
            if (
              row
                ? new Date(row.expires_at) <= now
                : s.mtimeMs < now.getTime() - 86400000
            ) {
              await unlink(path);
              count++;
            }
          }
        }
        await c.query(
          "DELETE FROM product.account_exports WHERE user_id=$1 AND expires_at<=$2",
          [owner, now],
        );
      });
    } finally {
      await release();
    }
  }
  return count;
}
