import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
export const BACKUP_DAYS = 30;
export function validateBackupManifest(m, now = new Date()) {
  const date = Date.parse(m?.created_at);
  if (
    m?.format !== "memory-loop-product-backup" ||
    ![1, 2].includes(m.version) ||
    (m.version === 2 && (!["full", "database-only"].includes(m.mode) || m.media_included !== (m.mode === "full"))) ||
    !Number.isFinite(date) ||
    date > now.getTime() + 300000
  )
    throw Error("Invalid product backup manifest");
  if (now.getTime() - date > BACKUP_DAYS * 86400000)
    throw Error("Backup expired; restoration is prohibited");
  return m;
}
export async function pruneProductBackups(
  root,
  { apply = false, now = new Date() } = {},
) {
  if (!isAbsolute(root || "") || root === "/")
    throw Error("Dedicated backup root required");
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error("Unsafe backup root");
  const result = [];
  for (const name of await readdir(root)) {
    if (!/^product-backup-\d{8}T\d{6}Z$/.test(name)) continue;
    const dir = join(root, name),
      s = await lstat(dir);
    if (!s.isDirectory() || s.isSymbolicLink()) continue;
    const path = join(dir, "manifest.json"),
      f = await lstat(path).catch(() => null);
    if (!f?.isFile() || f.isSymbolicLink() || f.size > 65536) continue;
    let manifest;
    try {
      manifest = JSON.parse(await readFile(path, "utf8"));
      validateBackupManifest(manifest, new Date(manifest.created_at));
    } catch {
      continue;
    }
    const stamp = new Date(manifest.created_at)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    if (name !== "product-backup-" + stamp) continue;
    if (
      now.getTime() - Date.parse(manifest.created_at) >
      BACKUP_DAYS * 86400000
    ) {
      result.push(name);
      if (apply) await rm(dir, { recursive: true, force: true });
    }
  }
  return { apply, expired: result };
}
