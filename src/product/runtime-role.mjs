import { assertMaintenanceDatabase } from "./operations/maintenance-target.mjs";
import {
  createProductPool,
  withProductTransaction,
  assertRehearsalDatabase,
  ProductDatabaseError,
} from "./database.mjs";

const writable = [
  "note_batches", "note_batch_items", "note_batch_images",
  "starter_installations",
  "starter_items",
  "account_exports",
  "deletion_challenges",
  "account_deletions",
  "client_sessions",
  "generation_usage",
  "profiles",
  "user_settings",
  "sessions",
  "decks",
  "notes",
  "cards",
  "templates",
  "review_log",
  "statistics_events",
  "media_assets",
  "note_media",
  "jobs",
  "mutation_receipts",
  "review_receipts",
];

export function createProductRuntimePool(env = process.env) {
  if (!env.PRODUCT_RUNTIME_DATABASE_URL)
    throw new ProductDatabaseError("RUNTIME_DATABASE_NOT_CONFIGURED");
  return createProductPool({
    ...env,
    PRODUCT_DATABASE_URL: env.PRODUCT_RUNTIME_DATABASE_URL,
  });
}

export async function assertRuntimeRole(client) {
  const {
    rows: [role],
  } =
    await client.query(`SELECT r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,r.rolreplication,
    has_database_privilege(current_database(),'CREATE') AS can_create_schema,
    has_schema_privilege(current_user,'product','CREATE') AS can_create,
    has_table_privilege(current_user,'product.schema_migrations','SELECT,INSERT,UPDATE,DELETE') AS can_migrate,
    EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='product' AND has_table_privilege(current_user,format('%I.%I',schemaname,tablename),'TRUNCATE')) AS can_truncate,
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='product' AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owns_tables
    FROM pg_roles r WHERE r.rolname=current_user`);
  if (!role || Object.values(role).some(Boolean))
    throw new ProductDatabaseError("UNSAFE_RUNTIME_ROLE");
}

/** Provision only an existing unprivileged role in the local rehearsal database. */
export async function configureProductRuntimeRole(
  pool,
  roleName,
  { target = null } = {},
) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(roleName || ""))
    throw new ProductDatabaseError("INVALID_RUNTIME_ROLE");
  return withProductTransaction(pool, async (client) => {
    if (target) await assertMaintenanceDatabase(client, target);
    else await assertRehearsalDatabase(client);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('memory-loop-runtime-grants'))",
    );
    const {
      rows: [role],
    } = await client.query(
      "SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=$1",
      [roleName],
    );
    if (!role || Object.values(role).some(Boolean))
      throw new ProductDatabaseError("UNSAFE_RUNTIME_ROLE");
    if (target && roleName !== target.apiRole)
      throw new ProductDatabaseError("INVALID_RUNTIME_ROLE");
    const quoted = `"${roleName}"`; // Identifier allowlist above excludes quote characters.
    await client.query(
      `REVOKE ALL ON SCHEMA product FROM ${quoted}; REVOKE ALL ON ALL TABLES IN SCHEMA product FROM ${quoted}; REVOKE ALL ON ALL SEQUENCES IN SCHEMA product FROM ${quoted}; GRANT USAGE ON SCHEMA product TO ${quoted}`,
    );
    await client.query(
      `GRANT SELECT ON product.release_compatibility,product.users,product.note_types TO ${quoted}; GRANT INSERT(id,auth_issuer,auth_subject) ON product.users TO ${quoted}; GRANT UPDATE(status) ON product.users TO ${quoted}`,
    );
    const { rows } = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='product'",
    );
    for (const { tablename } of rows)
      if (writable.includes(tablename)) {
        await client.query(
          `GRANT SELECT,INSERT,UPDATE,DELETE ON product."${tablename}" TO ${quoted}`,
        );
      }
    await client.query(
      `GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA product TO ${quoted}`,
    );
    for (const name of [
      "request_user_id",
      "request_issuer",
      "request_subject",
      "request_session_id",
    ]) {
      const {
        rows: [fn],
      } = await client.query("SELECT to_regprocedure($1) AS name", [
        `product.${name}()`,
      ]);
      if (fn.name)
        await client.query(
          `GRANT EXECUTE ON FUNCTION product.${name}() TO ${quoted}`,
        );
    }
    return { role: roleName, scope: "local-test-database" };
  });
}
