import { createProductPool, productDatabaseConfig } from "../database.mjs";
import { environmentLayout } from "./environments.mjs";
import { pruneProductBackups } from "../privacy/backup-policy.mjs";
import {
  createProductBackup,
  verifyBackupFiles,
  restoreBackupRehearsal,
} from "./backup.mjs";
import { parseBackupArguments } from "./backup-arguments.mjs";
let args;
let pool;
try {
  args = parseBackupArguments(process.argv.slice(2));
  const command = args.command;
  const layout = environmentLayout(
      process.env.PRODUCT_ENVIRONMENT,
      process.env.PRODUCT_DEPLOY_HOSTNAME,
    ),
    connection = productDatabaseConfig();
  if (
    connection.database !== layout.database ||
    connection.user !== `ml_${layout.name}_backup` ||
    !["127.0.0.1", "localhost"].includes(connection.host)
  )
    throw Error("BACKUP_TARGET_MISMATCH");
  pool = createProductPool();
  if (command === "create") {
    const r = await createProductBackup(pool, {
      connection,
      mediaRoot: layout.mediaRoot,
      backupRoot: layout.backupRoot,
      pgBin: "/usr/lib/postgresql/18/bin",
      mode: args.mode,
    });
    // These snapshots are root-private; the unprivileged worker cannot prune them.
    const retention = await pruneProductBackups(layout.backupRoot, {
      apply: true,
    });
    console.log(
      JSON.stringify({
        ok: true,
        directory: r.directory,
        database: layout.database,
        mode: r.manifest.mode,
        media_files: r.manifest.media_included ? r.manifest.media_files : 0,
        referenced_media_files: r.manifest.media_files,
        complete: true,
        expired_removed: retention.expired.length,
      }),
    );
  } else if (command === "verify") {
    const r = await verifyBackupFiles(args.directory);
    if (r.manifest.database !== layout.database)
      throw Error("BACKUP_TARGET_MISMATCH");
    console.log(JSON.stringify({ ok: true, mode: r.mediaIncluded ? "full" : "database-only", media_files: r.mediaIncluded ? r.inventory.length : 0, referenced_media_files: r.inventory.length }));
  } else if (command === "restore-check") {
    const r = await verifyBackupFiles(args.directory);
    if (r.manifest.database !== layout.database)
      throw Error("BACKUP_TARGET_MISMATCH");
    console.log(
      JSON.stringify({
        ok: true,
        ...(await restoreBackupRehearsal(pool, {
          connection,
          pgBin: "/usr/lib/postgresql/18/bin",
          directory: args.directory,
          mediaDestination: args.mediaDestination,
        })),
      }),
    );
  } else throw Error("INVALID_BACKUP_COMMAND");
} catch {
  console.error(JSON.stringify({ ok: false, code: "BACKUP_OPERATION_FAILED" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
