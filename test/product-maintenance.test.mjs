import { runMaintenance } from "../src/product/operations/maintenance.mjs";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { legacyFixture } from "./helpers/product-fixture.mjs";
import {
  prepareLegacyImport,
  importLegacyCollection,
} from "../src/product/legacy-import.mjs";
import { verifyLegacyCollection } from "../src/product/legacy-verify.mjs";
import { materializeLegacyMedia } from "../src/product/operations/legacy-media.mjs";
import { establishProductSession } from "../src/product/auth/accounts.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  createProductPool,
  productDatabaseConfig,
} from "../src/product/database.mjs";
import {
  maintenanceTarget,
  assertMaintenanceDatabase,
} from "../src/product/operations/maintenance-target.mjs";
import { migrateProductDatabase } from "../src/product/migrations.mjs";
import { configureProductRuntimeRole } from "../src/product/runtime-role.mjs";
import { configureProductWorkerRole } from "../src/product/worker-role.mjs";
import { assertSchemaCompatible } from "../src/product/operations/compatibility.mjs";
test("maintenance rejects an unvalidated target and a wrong database or role", async () => {
  const target = maintenanceTarget("staging", "preview.example.test");
  const client = {
    query: async () => ({
      rows: [
        {
          database: target.database,
          role: target.migrationRole,
          owner: target.migrationRole,
          address: "127.0.0.1",
        },
      ],
    }),
  };
  await assertMaintenanceDatabase(client, target);
  await assert.rejects(() => assertMaintenanceDatabase(client, { ...target }), {
    code: "MAINTENANCE_TARGET_REQUIRED",
  });
  await assert.rejects(
    () =>
      assertMaintenanceDatabase(
        {
          query: async () => ({
            rows: [
              {
                database: "personal",
                role: "postgres",
                owner: "postgres",
                address: null,
              },
            ],
          }),
        },
        target,
      ),
    { code: "MAINTENANCE_TARGET_MISMATCH" },
  );
});
test(
  "normal-named deployment database needs explicit owner target; schema and grants are verified",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const admin = new pg.Pool({
      ...productDatabaseConfig({
        ...process.env,
        PRODUCT_DATABASE_URL: process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
      }),
      statement_timeout: 120000,
      query_timeout: 125000,
    });
    const target = maintenanceTarget("staging", "preview.example.test");
    let pool,
      created = false;
    const roles = [];
    const cliPassword = randomUUID().replaceAll("-", "");
    try {
      assert.equal(
        (
          await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [
            target.database,
          ])
        ).rowCount,
        0,
        "isolated deployment test DB must not exist",
      );
      for (const role of [
        target.migrationRole,
        target.apiRole,
        target.workerRole,
      ]) {
        await admin.query(
          `CREATE ROLE ${role} LOGIN PASSWORD '${cliPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
        );
        roles.push(role);
      }
      await admin.query(
        `CREATE DATABASE ${target.database} OWNER ${target.migrationRole}`,
      );
      created = true;
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
      url.pathname = "/" + target.database;
      pool = new pg.Pool({
        ...productDatabaseConfig({
          ...process.env,
          PRODUCT_DATABASE_URL: url.toString(),
        }),
        options: `-c timezone=UTC -c role=${target.migrationRole}`,
      });
      await assert.rejects(migrateProductDatabase(pool), {
        code: "REHEARSAL_DATABASE_REQUIRED",
      });
      const first = await migrateProductDatabase(pool, { target });
      assert.ok(first.applied.includes("030_legacy_auxiliary.sql"));
      assert.equal(
        (await migrateProductDatabase(pool, { target })).applied.length,
        0,
      );
      await configureProductRuntimeRole(pool, target.apiRole, { target });
      await configureProductWorkerRole(pool, target.workerRole, { target });
      assert.equal((await assertSchemaCompatible(pool)).api_major, 1);
      const cliUrl = new URL(url);
      cliUrl.username = target.migrationRole;
      cliUrl.password = cliPassword;
      assert.equal(
        (
          await runMaintenance(
            {
              ...process.env,
              PRODUCT_DATABASE_URL: cliUrl.toString(),
              PRODUCT_ENVIRONMENT: target.name,
              PRODUCT_DEPLOY_HOSTNAME: target.hostname,
            },
            "verify-schema",
          )
        ).schema_version,
        31,
      );
      await assert.rejects(
        configureProductRuntimeRole(pool, "memory_loop_api_test", { target }),
        { code: "INVALID_RUNTIME_ROLE" },
      );
      const legacy = await legacyFixture();
      const api = new pg.Pool({
        ...productDatabaseConfig({
          ...process.env,
          PRODUCT_DATABASE_URL: url.toString(),
        }),
        options: `-c timezone=UTC -c role=${target.apiRole}`,
      });
      try {
        const identity = {
          issuer: "https://migration.example.test/auth/v1",
          subject: randomUUID(),
          sessionId: randomUUID(),
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          emailConfirmedAt: new Date().toISOString(),
        };
        const owner = await establishProductSession(api, identity);
        const prepared = await prepareLegacyImport(legacy);
        prepared.studyTimeZone = "Europe/Kyiv";
        await assert.rejects(
          importLegacyCollection(pool, prepared, randomUUID(), { target }),
          { code: "VERIFIED_OWNER_REQUIRED" },
        );
        assert.equal(
          (await importLegacyCollection(pool, prepared, owner.id, { target }))
            .status,
          "imported",
        );
        assert.equal(
          (await verifyLegacyCollection(pool, prepared, owner.id, { target }))
            .status,
          "verified",
        );
        assert.equal(
          (
            await materializeLegacyMedia(
              pool,
              prepared,
              owner.id,
              join(legacy.root, "private-copy"),
              { target },
            )
          ).files,
          3,
        );
        assert.equal(
          (
            await materializeLegacyMedia(
              pool,
              prepared,
              owner.id,
              join(legacy.root, "private-copy"),
              { target, verifyOnly: true },
            )
          ).verified,
          true,
        );
        const second = await establishProductSession(api, {
          ...identity,
          subject: randomUUID(),
          sessionId: randomUUID(),
        });
        await assert.rejects(
          importLegacyCollection(pool, prepared, second.id, { target }),
          { code: "IMPORT_TARGET_NOT_EMPTY" },
        );
        assert.equal(
          (
            await pool.query(
              "SELECT bool_and(relforcerowsecurity) AS safe FROM pg_class WHERE oid=ANY(ARRAY['product.notes'::regclass,'product.cards'::regclass,'product.media_assets'::regclass])",
            )
          ).rows[0].safe,
          true,
        );
        assert.equal(
          (await api.query("SELECT count(*)::int AS n FROM product.notes"))
            .rows[0].n,
          0,
        );
      } finally {
        await api.end();
        await rm(legacy.root, { recursive: true, force: true });
      }
      await pool.query(
        "UPDATE product.release_compatibility SET schema_version=999",
      );
      await assert.rejects(assertSchemaCompatible(pool), {
        code: "SCHEMA_RELEASE_MISMATCH",
      });
    } finally {
      await pool?.end();
      if (created) await admin.query(`DROP DATABASE ${target.database}`);
      for (const role of roles.reverse())
        await admin.query(`DROP ROLE ${role}`);
      await admin.end();
    }
  },
);
