import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { createProductPool, ProductDatabaseError } from "../database.mjs";
import { migrateProductDatabase, loadMigrations } from "../migrations.mjs";
import { configureProductRuntimeRole } from "../runtime-role.mjs";
import { configureProductWorkerRole } from "../worker-role.mjs";
import {
  maintenanceTarget,
  assertMaintenanceDatabase,
} from "./maintenance-target.mjs";
import { assertSchemaCompatible } from "./compatibility.mjs";
export async function runMaintenance(env, command) {
  const target = maintenanceTarget(
      env.PRODUCT_ENVIRONMENT,
      env.PRODUCT_DEPLOY_HOSTNAME,
    ),
    pool = createProductPool(env);
  try {
    const c = await pool.connect();
    try {
      await assertMaintenanceDatabase(c, target);
    } finally {
      c.release();
    }
    if (command === "plan")
      return {
        environment: target.name,
        database: target.database,
        migrations: (await loadMigrations()).map((m) => ({
          name: m.name,
          checksum: m.checksum,
        })),
      };
    if (command === "migrate") {
      const hasSchema = (
        await pool.query(
          "SELECT to_regclass('product.schema_migrations') IS NOT NULL AS exists",
        )
      ).rows[0].exists;
      if (hasSchema) {
        const m = JSON.parse(
          await readFile(env.PRODUCT_MIGRATION_BACKUP_MANIFEST || "", "utf8"),
        );
        if (
          m.format !== "memory-loop-product-backup" ||
          m.database !== target.database ||
          !m.complete ||
          !Number.isFinite(Date.parse(m.created_at)) ||
          Date.now() - Date.parse(m.created_at) > 3600000 ||
          Date.parse(m.created_at) > Date.now() + 300000
        )
          throw new ProductDatabaseError("RECENT_BACKUP_REQUIRED");
      }
      return await migrateProductDatabase(pool, { target });
    }
    if (command === "grants") {
      await configureProductRuntimeRole(pool, target.apiRole, { target });
      await configureProductWorkerRole(pool, target.workerRole, { target });
      return { granted: true, environment: target.name };
    }
    if (command === "verify-schema") return await assertSchemaCompatible(pool);
    throw new ProductDatabaseError("INVALID_MAINTENANCE_COMMAND");
  } finally {
    await pool.end();
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(
      JSON.stringify({
        ok: true,
        ...(await runMaintenance(process.env, process.argv[2])),
      }),
    );
  } catch (e) {
    console.error(
      JSON.stringify({
        ok: false,
        code: e instanceof ProductDatabaseError ? e.code : "MAINTENANCE_FAILED",
      }),
    );
    process.exitCode = 1;
  }
}
