import {
  mkdir,
  readFile,
  writeFile,
  lstat,
  readdir,
  rename,
  rm,
  copyFile,
  open,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve, isAbsolute } from "node:path";
import { spawn } from "node:child_process";
import { privateAssetBytes } from "../media.mjs";
import { validateBackupManifest } from "../privacy/backup-policy.mjs";
async function syncTree(path) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) throw Error("UNSAFE_BACKUP_PATH");
  if (stat.isDirectory())
    for (const name of await readdir(path)) await syncTree(join(path, name));
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
export async function fileHash(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
export function pgCommand(bin, name, args, connection) {
  const env = {
    ...process.env,
    PGHOST: connection.host,
    PGPORT: String(connection.port),
    PGUSER: connection.user,
    PGPASSWORD: connection.password || "",
    PGDATABASE: connection.database,
    PGOPTIONS: "-c timezone=UTC",
  };
  return new Promise((yes, no) => {
    const child = spawn(join(bin, name), args, {
      env,
      stdio: ["ignore", "ignore", "pipe"],
    });
    child.stderr.resume();
    child.once("error", () => no(Error("POSTGRES_TOOL_FAILED")));
    child.once("close", (code) =>
      code === 0 ? yes() : no(Error("POSTGRES_TOOL_FAILED")),
    );
  });
}
export async function tableDigests(c) {
  const result = {};
  const { rows } = await c.query(
    "SELECT tablename FROM pg_tables WHERE schemaname='product' ORDER BY tablename",
  );
  for (const { tablename } of rows) {
    if (!/^[a-z_]+$/.test(tablename)) throw Error("UNKNOWN_TABLE");
    const hash = createHash("sha256");
    let count = 0;
    await c.query(
      `DECLARE backup_rows NO SCROLL CURSOR FOR SELECT to_jsonb(t)::text AS line FROM product.${tablename} t ORDER BY to_jsonb(t)::text COLLATE "C"`,
    );
    try {
      while (true) {
        const chunk = await c.query("FETCH 500 FROM backup_rows");
        if (!chunk.rowCount) break;
        for (const row of chunk.rows) {
          hash.update(row.line + "\n");
          count++;
        }
      }
    } finally {
      await c.query("CLOSE backup_rows");
    }
    result[tablename] = { rows: count, sha256: hash.digest("hex") };
  }
  return result;
}
async function safeDirectory(path) {
  if (!isAbsolute(path) || path === "/")
    throw Error("DEDICATED_DIRECTORY_REQUIRED");
  const s = await lstat(path);
  if (!s.isDirectory() || s.isSymbolicLink()) throw Error("UNSAFE_DIRECTORY");
}
export async function createProductBackup(
  pool,
  {
    connection,
    mediaRoot,
    backupRoot,
    pgBin,
    now = new Date(),
    afterSnapshot,
    afterPublish,
    mode = "full",
  } = {},
) {
  if (!["full", "database-only"].includes(mode)) throw Error("INVALID_BACKUP_MODE");
  // A database-only snapshot must also work when media storage is unavailable.
  if (mode === "full") await safeDirectory(mediaRoot);
  await safeDirectory(backupRoot);
  if (
    resolve(backupRoot).startsWith(resolve(mediaRoot) + "/") ||
    resolve(mediaRoot).startsWith(resolve(backupRoot) + "/") ||
    resolve(mediaRoot) === resolve(backupRoot)
  )
    throw Error("BACKUP_ROOT_OVERLAP");
  const stamp = now
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z"),
    final = join(backupRoot, "product-backup-" + stamp),
    temporary = join(backupRoot, ".pending-" + randomUUID());
  if (await lstat(final).catch(() => null))
    throw Error("BACKUP_ALREADY_EXISTS");
  await mkdir(temporary, { mode: 0o700 });
  const c = await pool.connect();
  let begun = false;
  try {
    const role = (
      await c.query(
        "SELECT rolsuper OR rolbypassrls AS full FROM pg_roles WHERE rolname=current_user",
      )
    ).rows[0];
    if (!role?.full) throw Error("BACKUP_ADMIN_REQUIRED");
    // Only orphan GC is paused. Reviews and immutable new uploads can continue.
    await c.query(
      "SELECT pg_advisory_lock(hashtext('product-backup'),hashtext('orphan-gc'))",
    );
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    begun = true;
    const database = (await c.query("SELECT current_database() AS name"))
      .rows[0].name;
    if (database !== connection.database)
      throw Error("BACKUP_DATABASE_MISMATCH");
    const snapshot = (await c.query("SELECT pg_export_snapshot() AS id"))
      .rows[0].id;
    const users = (
      await c.query("SELECT id::text FROM product.users ORDER BY id")
    ).rows;
    for (const user of users)
      await c.query(
        "SELECT pg_advisory_lock_shared(hashtext('account-files'),hashtext($1))",
        [user.id],
      );
    await afterSnapshot?.();
    const tables = await tableDigests(c);
    await pgCommand(
      pgBin,
      "pg_dump",
      [
        "--format=custom",
        "--file",
        join(temporary, "database.dump"),
        "--snapshot",
        snapshot,
        "--no-password",
      ],
      connection,
    );
    const assets = (
        await c.query("SELECT * FROM product.media_assets ORDER BY user_id,id")
      ).rows,
      inventory = [];
    for (const asset of assets) {
      if (mode === "database-only") {
        // Keep the original media identities and hashes, without reading files.
        // Restored notes retain their links; media must come from the mirror.
        inventory.push({ path: asset.storage_key, bytes: Number(asset.byte_size), sha256: asset.sha256 });
        continue;
      }
      const bytes = await privateAssetBytes(
          mediaRoot,
          { userId: asset.user_id },
          asset,
        ),
        target = join(temporary, "media", asset.storage_key);
      await mkdir(resolve(target, ".."), { recursive: true, mode: 0o700 });
      await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
      inventory.push({
        path: asset.storage_key,
        bytes: bytes.length,
        sha256: asset.sha256,
      });
    }
    if (mode === "full") await mkdir(join(temporary, "media"), { recursive: true, mode: 0o700 });
    await writeFile(
      join(temporary, "inventory.json"),
      JSON.stringify(inventory),
      { mode: 0o600 },
    );
    const manifest = {
      format: "memory-loop-product-backup",
      version: 2,
      mode,
      media_included: mode === "full",
      created_at: now.toISOString(),
      database,
      complete: true,
      consistent_snapshot: true,
      independent_deletion_ledger_required: true,
      tables,
      media_files: inventory.length,
      media_bytes: inventory.reduce((n, i) => n + i.bytes, 0),
      database_sha256: await fileHash(join(temporary, "database.dump")),
      inventory_sha256: await fileHash(join(temporary, "inventory.json")),
    };
    await c.query("COMMIT");
    begun = false;
    await writeFile(
      join(temporary, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      { mode: 0o600 },
    );
    await syncTree(temporary);
    await rename(temporary, final);
    const parent = await open(backupRoot, "r");
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
    // A mirror consumer may keep the immutable-file protection until its
    // transfer is verified. Normal backups have no consumer and return here.
    // The DB transaction is already committed; ordinary reviews can continue.
    await afterPublish?.({ directory: final, manifest });
    return { directory: final, manifest };
  } catch (e) {
    if (begun) await c.query("ROLLBACK").catch(() => {});
    await rm(temporary, { recursive: true, force: true });
    throw e;
  } finally {
    await c.query("SELECT pg_advisory_unlock_all()").catch(() => {});
    c.release();
  }
}
export async function verifyBackupFiles(directory, now = new Date()) {
  await safeDirectory(directory);
  const manifest = JSON.parse(
    await readFile(join(directory, "manifest.json"), "utf8"),
  );
  validateBackupManifest(manifest, now);
  if (
    !manifest.complete ||
    !manifest.consistent_snapshot ||
    !manifest.independent_deletion_ledger_required
  )
    throw Error("INCOMPLETE_BACKUP");
  for (const [file, key] of [
    ["database.dump", "database_sha256"],
    ["inventory.json", "inventory_sha256"],
  ]) {
    const s = await lstat(join(directory, file));
    if (
      !s.isFile() ||
      s.isSymbolicLink() ||
      (await fileHash(join(directory, file))) !== manifest[key]
    )
      throw Error("BACKUP_HASH_MISMATCH");
  }
  const inventory = JSON.parse(
    await readFile(join(directory, "inventory.json"), "utf8"),
  );
  if (!Array.isArray(inventory) || inventory.length !== manifest.media_files)
    throw Error("BACKUP_INVENTORY_MISMATCH");
  const mediaIncluded = manifest.version === 1 || manifest.mode === "full";
  if (!mediaIncluded && await lstat(join(directory, "media")).catch(e => {
    if (e.code === "ENOENT") return null;
    throw e;
  })) throw Error("DATABASE_ONLY_BACKUP_CONTAINS_MEDIA");
  const paths = new Set();
  let mediaBytes = 0;
  for (const item of inventory) {
    if (!item || typeof item.path !== "string" || !Number.isSafeInteger(item.bytes) || item.bytes < 0 || !/^[a-f0-9]{64}$/.test(item.sha256) || paths.has(item.path))
      throw Error("BACKUP_INVENTORY_MISMATCH");
    paths.add(item.path);
    mediaBytes += item.bytes;
    const parts = item.path.split("/");
    if (
      parts[0] !== "private" ||
      !/^[a-f0-9-]{36}$/.test(parts[1]) ||
      parts.some((p) => !p || p === ".." || p === "." || p.includes("\\"))
    )
      throw Error("UNSAFE_BACKUP_PATH");
    if (mediaIncluded) await privateAssetBytes(
      join(directory, "media"),
      { userId: parts[1] },
      { storage_key: item.path, byte_size: item.bytes, sha256: item.sha256 },
    );
  }
  if (mediaBytes !== manifest.media_bytes) throw Error("BACKUP_INVENTORY_MISMATCH");
  return { manifest, inventory, mediaIncluded };
}
export async function restoreBackupRehearsal(
  admin,
  { connection, pgBin, directory, mediaDestination, now = new Date() } = {},
) {
  const { manifest, inventory, mediaIncluded } = await verifyBackupFiles(directory, now);
  const database =
    "memory_loop_restore_" +
    randomUUID().replaceAll("-", "").slice(0, 16) +
    "_test";
  if (mediaIncluded) {
    if (!mediaDestination || !isAbsolute(mediaDestination) || mediaDestination === "/") throw Error("DEDICATED_DIRECTORY_REQUIRED");
    if (await lstat(mediaDestination).catch(e => { if (e.code === "ENOENT") return null; throw e; }))
      throw Error("RESTORE_MEDIA_MUST_BE_NEW");
  } else if (mediaDestination !== undefined) {
    // Do not create an empty folder that could be mistaken for restored media.
    throw Error("DATABASE_ONLY_RESTORE_HAS_NO_MEDIA_DESTINATION");
  }
  // A new DB only. Never DROP/overwrite an existing caller-selected database.
  await admin.query(`CREATE DATABASE ${database}`);
  let pool;
  try {
    await pgCommand(
      pgBin,
      "pg_restore",
      [
        "--exit-on-error",
        "--single-transaction",
        "--no-owner",
        "--no-privileges",
        "--dbname",
        database,
        join(directory, "database.dump"),
      ],
      { ...connection, database },
    );
    const { default: pg } = await import("pg");
    pool = new pg.Pool({
      ...connection,
      database,
      ssl: false,
      options: "-c timezone=UTC",
    });
    const c = await pool.connect();
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const tables = await tableDigests(c);
      if (JSON.stringify(tables) !== JSON.stringify(manifest.tables))
        throw Error("RESTORE_TABLE_MISMATCH");
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    if (mediaIncluded) {
    await mkdir(mediaDestination, { mode: 0o700 });
    for (const item of inventory) {
      const target = join(mediaDestination, item.path);
      await mkdir(resolve(target, ".."), { recursive: true, mode: 0o700 });
      await copyFile(join(directory, "media", item.path), target);
    }
    for (const item of inventory)
      await privateAssetBytes(
        mediaDestination,
        { userId: item.path.split("/")[1] },
        { storage_key: item.path, byte_size: item.bytes, sha256: item.sha256 },
      );
    }
    return {
      database,
      mode: mediaIncluded ? "full" : "database-only",
      mediaDestination: mediaIncluded ? mediaDestination : null,
      requires_media_recovery: !mediaIncluded,
      referenced_media_files: inventory.length,
      verified: true,
      tables: Object.keys(manifest.tables).length,
      media_files: mediaIncluded ? inventory.length : 0,
      requires_deletion_reconciliation: true,
      requires_role_grants: true,
    };
  } catch (e) {
    await pool?.end();
    pool = null;
    await admin.query(`DROP DATABASE ${database}`);
    if (mediaIncluded) await rm(mediaDestination, { recursive: true, force: true });
    throw e;
  } finally {
    await pool?.end();
  }
}
