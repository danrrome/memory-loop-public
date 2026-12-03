import { lstat, readdir, readFile, unlink, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { workerTx } from "./worker-queue.mjs";
import { setRequestOwner } from "./user-transaction.mjs";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function directory(path) {
  try {
    const s = await lstat(path);
    return s.isDirectory() && !s.isSymbolicLink();
  } catch {
    return false;
  }
}
const entries = async (path) => {
  try {
    return await readdir(path);
  } catch {
    return [];
  }
};
async function collectPrivateGarbageUnlocked(
  pool,
  { mediaRoot, now = new Date(), olderThanMs = 24 * 3600 * 1000 } = {},
) {
  if (!isAbsolute(mediaRoot || "") || !(await directory(mediaRoot)))
    throw Error("Private media root unavailable.");
  // Never offer an API to select arbitrary cleanup paths or shorten the safety interval.
  const cutoff = new Date(
      now.getTime() - Math.max(24 * 3600 * 1000, olderThanMs),
    ),
    counts = { assets: 0, orphans: 0, temporary: 0 };
  const privateRoot = join(mediaRoot, "private");
  if (await directory(privateRoot))
    for (const userId of (await entries(privateRoot)).filter((s) =>
      uuid.test(s),
    )) {
      const dir = join(privateRoot, userId);
      if (!(await directory(dir))) continue;
      const candidates = await workerTx(
        pool,
        async (c) => {
          await setRequestOwner(c, userId);
          return (
            await c.query(
              "SELECT id FROM product.media_assets WHERE user_id=$1 AND created_at<$2 ORDER BY created_at LIMIT 100",
              [userId, cutoff.toISOString()],
            )
          ).rows;
        },
        { readOnly: true },
      );
      for (const { id } of candidates) {
        const key = await workerTx(pool, async (c) => {
          await setRequestOwner(c, userId);
          const {
            rows: [a],
          } = await c.query(
            "SELECT storage_key FROM product.media_assets WHERE user_id=$1 AND id=$2 FOR UPDATE",
            [userId, id],
          );
          if (!a || a.storage_key !== `private/${userId}/${id}`) return null;
          // A fresh snapshot after taking the asset lock sees links committed while we waited.
          const protectedRow = await c.query(
            `SELECT 1 FROM product.note_media WHERE user_id=$1 AND asset_id=$2 UNION ALL SELECT 1 FROM product.note_batch_images WHERE user_id=$1 AND asset_id=$2 UNION ALL SELECT 1 FROM product.jobs WHERE user_id=$1 AND status IN ('queued','running') AND payload->>'asset_id'=$2::text LIMIT 1`,
            [userId, id],
          );
          if (protectedRow.rowCount) return null;
          await c.query(
            "DELETE FROM product.media_assets WHERE user_id=$1 AND id=$2",
            [userId, id],
          );
          return a.storage_key;
        });
        // Only after a confirmed COMMIT. A lost acknowledgement leaves the file for orphan GC.
        if (key) {
          await unlink(join(mediaRoot, key)).catch(() => {});
          counts.assets++;
        }
      }
      for (const id of (await entries(dir))
        .filter((s) => uuid.test(s))
        .slice(0, 1000)) {
        const path = join(dir, id),
          stat = await lstat(path).catch(() => null);
        if (
          !stat?.isFile() ||
          stat.isSymbolicLink() ||
          stat.mtimeMs >= cutoff.getTime()
        )
          continue;
        const keep = await workerTx(
          pool,
          async (c) => {
            await setRequestOwner(c, userId);
            return (
              await c.query(
                "SELECT 1 FROM product.media_assets WHERE user_id=$1 AND id=$2 UNION ALL SELECT 1 FROM product.jobs WHERE user_id=$1 AND status='running' LIMIT 1",
                [userId, id],
              )
            ).rowCount;
          },
          { readOnly: true },
        );
        if (!keep) {
          await unlink(path);
          counts.orphans++;
        }
      }
    }
  const work = join(mediaRoot, ".work");
  if (await directory(work))
    for (const name of (await entries(work))
      .filter((s) => /^memory-loop-apkg-[a-z0-9]{6}$/i.test(s))
      .slice(0, 100)) {
      const path = join(work, name),
        s = await lstat(path).catch(() => null);
      if (
        !s?.isDirectory() ||
        s.isSymbolicLink() ||
        s.mtimeMs >= cutoff.getTime()
      )
        continue;
      let marker;
      try {
        const raw = await readFile(join(path, ".job.json"), "utf8");
        if (raw.length > 1000) continue;
        marker = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!uuid.test(marker.jobId || "")) continue;
      const running = await workerTx(
        pool,
        async (c) =>
          (
            await c.query(
              "SELECT 1 FROM product.jobs WHERE id=$1 AND status='running' AND lease_until>$2",
              [marker.jobId, now.toISOString()],
            )
          ).rowCount,
        { readOnly: true },
      );
      if (!running) {
        await rm(path, { recursive: true, force: true });
        counts.temporary++;
      }
    }
  return counts;
}

// Backup pauses destructive orphan GC while it copies immutable registered files.
export async function collectPrivateGarbage(pool, options = {}) {
  const guard = await pool.connect();
  try {
    await guard.query(
      "SELECT pg_advisory_lock_shared(hashtext('product-backup'),hashtext('orphan-gc'))",
    );
    return await collectPrivateGarbageUnlocked(pool, options);
  } finally {
    await guard
      .query(
        "SELECT pg_advisory_unlock_shared(hashtext('product-backup'),hashtext('orphan-gc'))",
      )
      .catch(() => {});
    guard.release();
  }
}
