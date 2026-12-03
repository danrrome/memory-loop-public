import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createProductPool,
  withProductTransaction,
} from "../src/product/database.mjs";
import { migrateProductDatabase } from "../src/product/migrations.mjs";
import {
  createProductRuntimePool,
  assertRuntimeRole,
  configureProductRuntimeRole,
} from "../src/product/runtime-role.mjs";

test("runtime connection never falls back to migration credentials", () => {
  assert.throws(
    () =>
      createProductRuntimePool({
        PRODUCT_DATABASE_URL: "postgresql://owner@localhost/demo_test",
      }),
    { code: "RUNTIME_DATABASE_NOT_CONFIGURED" },
  );
});
test(
  "API role cannot migrate, truncate or bypass owner policies",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const admin = createProductPool({
      ...process.env,
      PRODUCT_DATABASE_URL: process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
    });
    const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
    url.username = process.env.PRODUCT_API_TEST_ROLE;
    const api = createProductRuntimePool({
      ...process.env,
      PRODUCT_RUNTIME_DATABASE_URL: url.toString(),
    });
    try {
      await migrateProductDatabase(admin);
      await configureProductRuntimeRole(
        admin,
        process.env.PRODUCT_API_TEST_ROLE,
      );
      const c = await api.connect();
      try {
        await assertRuntimeRole(c);
        await assert.rejects(c.query("TRUNCATE product.notes"), {
          code: "42501",
        });
        await assert.rejects(c.query("CREATE TABLE product.attack(id int)"), {
          code: "42501",
        });
      } finally {
        c.release();
      }
      const owner = await admin.connect();
      try {
        await assert.rejects(assertRuntimeRole(owner), {
          code: "UNSAFE_RUNTIME_ROLE",
        });
      } finally {
        owner.release();
      }
    } finally {
      await api.end();
      await admin.end();
    }
  },
);
test(
  "an extra TRUNCATE grant makes an otherwise unprivileged runtime login unsafe",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const admin = createProductPool({
      ...process.env,
      PRODUCT_DATABASE_URL: process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
    });
    const role = `unsafe_${randomUUID().replaceAll("-", "")}`;
    const password = randomUUID().replaceAll("-", "");
    let api;
    let created = false;
    try {
      await migrateProductDatabase(admin);
      await admin.query(
        `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
      );
      created = true;
      await configureProductRuntimeRole(admin, role);
      await withProductTransaction(admin, async (client) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('memory-loop-runtime-grants'))",
        );
        await client.query(`GRANT TRUNCATE ON product.notes TO ${role}`);
      });
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
      url.username = role;
      url.password = password;
      api = createProductRuntimePool({
        ...process.env,
        PRODUCT_RUNTIME_DATABASE_URL: url.toString(),
      });
      const client = await api.connect();
      try {
        await assert.rejects(assertRuntimeRole(client), {
          code: "UNSAFE_RUNTIME_ROLE",
        });
      } finally {
        client.release();
      }
    } finally {
      await api?.end();
      if (created)
        await withProductTransaction(admin, async (client) => {
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtext('memory-loop-runtime-grants'))",
          );
          await client.query(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
        });
      await admin.end();
    }
  },
);
