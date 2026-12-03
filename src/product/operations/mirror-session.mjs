import { createInterface } from "node:readline";
import { createProductPool, productDatabaseConfig } from "../database.mjs";
import { createProductBackup } from "./backup.mjs";
import { environmentLayout } from "./environments.mjs";

// This narrow server operation creates no media copy. It holds the backup's
// existing orphan-GC/account-file locks while a trusted SSH client reads the
// immutable files, then releases them after the client verifies its mirror.
let pool, reader;
try {
  if (process.argv.length !== 2) throw Error("INVALID_MIRROR_ARGUMENTS");
  const layout = environmentLayout(process.env.PRODUCT_ENVIRONMENT, process.env.PRODUCT_DEPLOY_HOSTNAME);
  const connection = productDatabaseConfig();
  if (layout.name !== "production" || connection.database !== layout.database || connection.user !== "ml_production_backup" || !["127.0.0.1", "localhost"].includes(connection.host))
    throw Error("MIRROR_TARGET_MISMATCH");
  pool = createProductPool();
  await createProductBackup(pool, {
    connection, mediaRoot: layout.mediaRoot, backupRoot: layout.backupRoot,
    pgBin: "/usr/lib/postgresql/18/bin", mode: "database-only",
    async afterPublish({ directory, manifest }) {
      reader = createInterface({ input: process.stdin });
      let timeout;
      const released = new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(Error("MIRROR_TRANSFER_TIMED_OUT")), 30 * 60 * 1000);
        reader.once("line", line => {
          try {
            const receipt = JSON.parse(line);
            if (receipt.action !== "release" || receipt.verified !== true) throw Error("MIRROR_NOT_VERIFIED");
            resolve();
          } catch { reject(Error("MIRROR_NOT_VERIFIED")); }
        });
        reader.once("close", () => reject(Error("MIRROR_CLIENT_DISCONNECTED")));
      });
      console.log(JSON.stringify({ phase: "ready", directory, mediaRoot: layout.mediaRoot,
        database: manifest.database, created_at: manifest.created_at,
        database_sha256: manifest.database_sha256, inventory_sha256: manifest.inventory_sha256 }));
      try { await released; } finally { clearTimeout(timeout); }
    },
  });
  console.log(JSON.stringify({ phase: "released", ok: true }));
} catch {
  console.error(JSON.stringify({ ok: false, code: "PRODUCT_MIRROR_SESSION_FAILED" }));
  process.exitCode = 1;
} finally {
  reader?.close();
  process.stdin.pause();
  await pool?.end();
}
