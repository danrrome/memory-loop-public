import { assertMaintenanceDatabase } from "./operations/maintenance-target.mjs";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  assertRehearsalDatabase,
  withProductTransaction,
  ProductDatabaseError,
} from "./database.mjs";

export const migrationDirectory = fileURLToPath(
  new URL("./migrations/", import.meta.url),
);

export async function loadMigrations(directory = migrationDirectory) {
  const files = (await readdir(directory)).sort();
  const migrations = [];
  for (const name of files) {
    if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(name))
      throw new ProductDatabaseError("INVALID_MIGRATION_NAME");
    if (migrations.some((m) => m.name.slice(0, 3) === name.slice(0, 3)))
      throw new ProductDatabaseError("DUPLICATE_MIGRATION_VERSION");
    const sql = await readFile(join(directory, name), "utf8");
    migrations.push({
      name,
      sql,
      checksum: createHash("sha256").update(sql).digest("hex"),
    });
  }
  return migrations;
}

export async function migrateProductDatabase(
  pool,
  { directory = migrationDirectory, target = null } = {},
) {
  const migrations = await loadMigrations(directory);
  return withProductTransaction(pool, async (client) => {
    if (target) await assertMaintenanceDatabase(client, target);
    else await assertRehearsalDatabase(client);
    // Одно соединение + транзакционная блокировка защищают от двух запусков сразу.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('memory-loop-product-migrations'))",
    );
    await client.query(`CREATE SCHEMA IF NOT EXISTS product;
      CREATE TABLE IF NOT EXISTS product.schema_migrations (
        name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    const { rows: applied } = await client.query(
      "SELECT name, checksum FROM product.schema_migrations ORDER BY name",
    );
    for (let i = 0; i < applied.length; i++) {
      if (
        applied[i].name !== migrations[i]?.name ||
        applied[i].checksum !== migrations[i]?.checksum
      ) {
        throw new ProductDatabaseError("MIGRATION_HISTORY_CHANGED");
      }
    }
    const pending = migrations.slice(applied.length);
    for (const migration of pending) {
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO product.schema_migrations(name, checksum) VALUES ($1, $2)",
        [migration.name, migration.checksum],
      );
    }
    return { applied: pending.map((m) => m.name), total: migrations.length };
  });
}
