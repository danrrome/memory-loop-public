import {
  createProductPool,
  assertRehearsalDatabase,
} from "../src/product/database.mjs";
import { migrateProductDatabase } from "../src/product/migrations.mjs";
import {
  prepareLegacyImport,
  importLegacyCollection,
} from "../src/product/legacy-import.mjs";
import { verifyLegacyCollection } from "../src/product/legacy-verify.mjs";
import { configureProductRuntimeRole } from "../src/product/runtime-role.mjs";

const command = process.argv[2];
if (!(
  (["check", "migrate"].includes(command) && process.argv.length === 3) ||
  (command === "runtime-grants" && process.argv.length === 4) ||
  (["import", "verify"].includes(command) && process.argv.length === 6)
)) {
  console.error(
    "Usage: product-database.mjs check|migrate | runtime-grants <existing-api-role> | import|verify <snapshot.sqlite> <media-directory> <owner-uuid>",
  );
  process.exitCode = 1;
} else {
  let pool;
  try {
    pool = createProductPool();
    if (command === "runtime-grants") {
      console.log(
        JSON.stringify({
          ok: true,
          ...(await configureProductRuntimeRole(pool, process.argv[3])),
        }),
      );
    } else if (["import", "verify"].includes(command)) {
      const prepared = await prepareLegacyImport({
        sqlitePath: process.argv[3],
        mediaRoot: process.argv[4],
      });
      const operation =
        command === "import" ? importLegacyCollection : verifyLegacyCollection;
      console.log(
        JSON.stringify({
          ok: true,
          ...(await operation(pool, prepared, process.argv[5])),
        }),
      );
    } else if (command === "migrate") {
      console.log(
        JSON.stringify({ ok: true, ...(await migrateProductDatabase(pool)) }),
      );
    } else {
      const client = await pool.connect();
      try {
        await assertRehearsalDatabase(client);
        const {
          rows: [row],
        } = await client.query(
          "SELECT current_setting('server_version') AS version",
        );
        console.log(
          JSON.stringify({
            ok: true,
            serverVersion: row.version,
            scope: "local-test-database",
          }),
        );
      } finally {
        client.release();
      }
    }
  } catch (error) {
    // Не выводим URI, password или detail из PostgreSQL.
    console.error(
      JSON.stringify({ ok: false, code: error.code || "DATABASE_ERROR" }),
    );
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}
