import { mkdir, lstat, copyFile, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { join, resolve, isAbsolute } from "node:path";
import {
  withProductTransaction,
  assertRehearsalDatabase,
} from "../database.mjs";
import { assertMaintenanceDatabase } from "./maintenance-target.mjs";
import { hashFile } from "../legacy-snapshot.mjs";
export async function materializeLegacyMedia(
  pool,
  prepared,
  owner,
  mediaDestination,
  { target = null, verifyOnly = false } = {},
) {
  if (
    !/^[a-f0-9-]{36}$/.test(owner) ||
    !isAbsolute(mediaDestination) ||
    !isAbsolute(prepared.mediaRoot || "") ||
    mediaDestination === "/" ||
    resolve(mediaDestination) === resolve(prepared.mediaRoot || "/") ||
    resolve(mediaDestination).startsWith(
      resolve(prepared.mediaRoot || "/") + "/",
    ) ||
    resolve(prepared.mediaRoot || "/").startsWith(
      resolve(mediaDestination) + "/",
    )
  )
    throw Error("INVALID_MEDIA_DESTINATION");
  const assets = await withProductTransaction(
    pool,
    async (c) => {
      if (target) {
        await assertMaintenanceDatabase(c, target);
        await c.query("SELECT set_config('memory_loop.user_id',$1,true)", [
          owner,
        ]);
      } else await assertRehearsalDatabase(c);
      return (
        await c.query(
          "SELECT storage_key,legacy_path,sha256,byte_size FROM product.media_assets WHERE user_id=$1 ORDER BY legacy_path",
          [owner],
        )
      ).rows;
    },
    { readOnly: true },
  );
  if (assets.length !== prepared.media.length)
    throw Error("IMPORT_MEDIA_COUNT_MISMATCH");
  const byPath = new Map(prepared.media.map((m) => [m.legacy_path, m]));
  const ensure = async (path) => {
    if (!verifyOnly) await mkdir(path, { recursive: true, mode: 0o700 });
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw Error("UNSAFE_MEDIA_DESTINATION");
  };
  await ensure(mediaDestination);
  for (const asset of assets) {
    const source = byPath.get(asset.legacy_path);
    if (
      !source ||
      source.sha256 !== asset.sha256 ||
      asset.storage_key !== `private/${owner}/${asset.legacy_path}`
    )
      throw Error("IMPORT_MEDIA_MISMATCH");
    const parts = asset.storage_key.split("/");
    if (parts.some((p) => !p || p === "." || p === ".." || p.includes("\\")))
      throw Error("UNSAFE_MEDIA_DESTINATION");
    let dir = mediaDestination;
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part);
      await ensure(dir);
    }
    const path = join(mediaDestination, asset.storage_key),
      exists = await lstat(path).catch(() => null);
    if (exists) {
      if (
        exists.isSymbolicLink() ||
        !exists.isFile() ||
        (await hashFile(path)).sha256 !== asset.sha256
      )
        throw Error("EXISTING_MEDIA_DIFFERS");
    } else {
      if (verifyOnly) throw Error("IMPORTED_MEDIA_MISSING");
      await copyFile(
        join(prepared.mediaRoot, asset.legacy_path),
        path,
        constants.COPYFILE_EXCL,
      );
      if ((await hashFile(path)).sha256 !== asset.sha256) {
        await unlink(path);
        throw Error("IMPORTED_MEDIA_HASH_MISMATCH");
      }
    }
  }
  return { verified: true, files: assets.length };
}
