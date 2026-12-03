import pg from "pg";
import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cardFixture } from "./helpers/product-card-fixture.mjs";
import { productDatabaseConfig } from "../src/product/database.mjs";
import {
  createProductBackup,
  verifyBackupFiles,
  restoreBackupRehearsal,
} from "../src/product/operations/backup.mjs";
import { parseBackupArguments } from "../src/product/operations/backup-arguments.mjs";
test("backup CLI explicitly selects media policy and rejects ignored flags", () => {
  assert.equal(parseBackupArguments(["create"]).mode, "full");
  assert.equal(parseBackupArguments(["create", "--without-media"]).mode, "database-only");
  for (const args of [
    ["create", "--withot-media"],
    ["create", "--without-media", "--without-media"],
    ["verify", "/backup", "--without-media"],
    ["restore-check", "--without-media"],
  ]) assert.throws(() => parseBackupArguments(args), /INVALID_BACKUP_ARGUMENTS/);
});
for (const mode of ["full", "database-only"]) {
test(
  `consistent ${mode} backup restores every table; changed backups are rejected`,
  {
    skip:
      !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL ||
      !process.env.PRODUCT_TEST_PG_BIN,
    timeout: 180000,
  },
  async () => {
    const previousUrl = process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL;
    const admin = new pg.Pool({
      ...productDatabaseConfig({
        ...process.env,
        PRODUCT_DATABASE_URL: previousUrl,
      }),
      statement_timeout: 120000,
      query_timeout: 125000,
    });
    const sourceDatabase =
      "memory_loop_backup_" +
      randomUUID().replaceAll("-", "").slice(0, 12) +
      "_test";
    await admin.query(`CREATE DATABASE ${sourceDatabase}`);
    const sourceUrl = new URL(previousUrl);
    sourceUrl.pathname = "/" + sourceDatabase;
    process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL = sourceUrl.toString();
    const h = await cardFixture(),
      root = await mkdtemp(join(tmpdir(), "ml-product-backup-"));
    let restored, backupPool, backupRole;
    const connection = productDatabaseConfig({
      ...process.env,
      PRODUCT_DATABASE_URL: process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
    });
    try {
      backupRole = "ml_backup_" + randomUUID().replaceAll("-", "").slice(0, 12);
      const password = randomUUID().replaceAll("-", "");
      await admin.query(
        `CREATE ROLE ${backupRole} LOGIN PASSWORD '${password}' BYPASSRLS CREATEDB NOSUPERUSER NOCREATEROLE NOREPLICATION`,
      );
      await h.f.admin.query(
        `GRANT USAGE ON SCHEMA product TO ${backupRole};GRANT SELECT ON ALL TABLES IN SCHEMA product TO ${backupRole};GRANT SELECT ON ALL SEQUENCES IN SCHEMA product TO ${backupRole};ALTER DEFAULT PRIVILEGES IN SCHEMA product GRANT SELECT ON TABLES TO ${backupRole}`,
      );
      connection.user = backupRole;
      connection.password = password;
      backupPool = new pg.Pool(connection);
      await mkdir(join(root, "backups"));
      const r = await createProductBackup(backupPool, {
        connection,
        mediaRoot: h.mediaRoot,
        backupRoot: join(root, "backups"),
        pgBin: process.env.PRODUCT_TEST_PG_BIN,
        mode,
      });
      assert.ok(r.manifest.complete);
      assert.ok(r.manifest.media_files >= 2);
      assert.equal(r.manifest.mode, mode);
      assert.equal(r.manifest.media_included, mode === "full");
      assert.equal(
        (await verifyBackupFiles(r.directory)).inventory.length,
        r.manifest.media_files,
      );
      restored = await restoreBackupRehearsal(backupPool, {
        connection,
        pgBin: process.env.PRODUCT_TEST_PG_BIN,
        directory: r.directory,
        mediaDestination: mode === "full" ? join(root, "restored-media") : undefined,
      });
      assert.ok(restored.verified);
      assert.equal(restored.requires_media_recovery, mode === "database-only");
      assert.equal(restored.referenced_media_files, r.manifest.media_files);
      assert.ok(restored.requires_deletion_reconciliation);
      const manifest = JSON.parse(
        await readFile(join(r.directory, "manifest.json"), "utf8"),
      );
      assert.ok(manifest.tables.review_log);
      assert.ok(manifest.tables.user_settings);
      assert.ok(manifest.tables.starter_items);
      await writeFile(join(r.directory, "inventory.json"), "[]");
      await assert.rejects(
        verifyBackupFiles(r.directory),
        /BACKUP_HASH_MISMATCH/,
      );
    } finally {
      await backupPool?.end();
      if (restored) await admin.query(`DROP DATABASE ${restored.database}`);
      await h.close();
      process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL = previousUrl;
      await admin.query(`DROP DATABASE ${sourceDatabase}`);
      if (backupRole) await admin.query(`DROP ROLE ${backupRole}`);
      await admin.end();
      await rm(root, { recursive: true, force: true });
    }
  },
);
}
