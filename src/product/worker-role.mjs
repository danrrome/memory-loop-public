import { assertMaintenanceDatabase } from "./operations/maintenance-target.mjs";
import {
  createProductPool,
  withProductTransaction,
  assertRehearsalDatabase,
  ProductDatabaseError,
} from "./database.mjs";
import { assertRuntimeRole } from "./runtime-role.mjs";
export function createProductWorkerPool(env = process.env) {
  if (!env.PRODUCT_WORKER_DATABASE_URL)
    throw new ProductDatabaseError("WORKER_NOT_CONFIGURED");
  return createProductPool({
    ...env,
    PRODUCT_DATABASE_URL: env.PRODUCT_WORKER_DATABASE_URL,
  });
}
export async function assertWorkerRole(client) {
  await assertRuntimeRole(client);
  const {
    rows: [r],
  } = await client.query(
    "SELECT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='product' AND tablename='jobs' AND policyname='worker_queue_access' AND current_user::name=ANY(roles)) AS allowed",
  );
  if (!r.allowed) throw new ProductDatabaseError("WORKER_ROLE_REQUIRED");
}
/** Provision a pre-created unprivileged worker login only in an isolated rehearsal DB. */
export async function configureProductWorkerRole(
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
    if (target && roleName !== target.workerRole)
      throw new ProductDatabaseError("INVALID_RUNTIME_ROLE");
    const quoted = '"' + roleName + '"';
    await client.query(
      `REVOKE ALL ON SCHEMA product FROM ${quoted}; REVOKE ALL ON ALL TABLES IN SCHEMA product FROM ${quoted}; REVOKE ALL ON ALL SEQUENCES IN SCHEMA product FROM ${quoted}; GRANT USAGE ON SCHEMA product TO ${quoted}; GRANT SELECT(id,status) ON product.users TO ${quoted}; GRANT SELECT ON product.release_compatibility,product.note_types,product.user_settings,product.decks TO ${quoted}; GRANT SELECT,INSERT ON product.cards,product.templates TO ${quoted}; GRANT SELECT,INSERT,UPDATE ON product.notes TO ${quoted}; GRANT SELECT,INSERT,UPDATE,DELETE ON product.media_assets,product.note_media TO ${quoted}; GRANT SELECT,UPDATE ON product.jobs TO ${quoted}; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA product TO ${quoted};`,
    );
    await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON product.note_batches,product.note_batch_items,product.note_batch_images TO ${quoted}; GRANT INSERT ON product.jobs,product.generation_usage TO ${quoted}`);
    for (const name of [
      "request_user_id",
      "request_issuer",
      "request_subject",
      "request_session_id",
    ])
      await client.query(
        `GRANT EXECUTE ON FUNCTION product.${name}() TO ${quoted}`,
      );
    await client.query(
      `GRANT SELECT,INSERT ON product.anki_import_receipts TO ${quoted}; GRANT SELECT,UPDATE ON product.generation_usage TO ${quoted}`,
    );
    await client.query(
      `GRANT SELECT ON product.profiles,product.templates,product.review_log,product.statistics_events TO ${quoted}; GRANT SELECT,DELETE ON product.legacy_auxiliary TO ${quoted}; GRANT SELECT,INSERT,DELETE ON product.account_exports TO ${quoted}`,
    );
    await client.query(
      `GRANT SELECT,DELETE ON product.statistics_events,product.review_log,product.review_receipts,product.mutation_receipts,product.generation_usage TO ${quoted}; GRANT SELECT(auth_issuer,auth_subject) ON product.users TO ${quoted}; GRANT UPDATE(status,auth_issuer,auth_subject) ON product.users TO ${quoted}; GRANT SELECT,DELETE ON product.profiles,product.user_settings,product.deletion_challenges,product.sessions,product.client_sessions TO ${quoted}; GRANT DELETE ON product.jobs TO ${quoted}; GRANT SELECT,UPDATE ON product.account_deletions TO ${quoted}; GRANT SELECT,DELETE ON product.starter_installations,product.starter_items TO ${quoted}; GRANT SELECT,DELETE ON product.legacy_imports,product.anki_import_receipts,product.decks,product.notes,product.templates TO ${quoted}`,
    );
    if (
      !(
        await client.query(
          "SELECT 1 FROM pg_policies WHERE schemaname='product' AND policyname='worker_account_deletions' AND $1::name=ANY(roles)",
          [roleName],
        )
      ).rowCount
    )
      await client.query(
        `CREATE POLICY worker_account_deletions ON product.account_deletions TO ${quoted} USING(true) WITH CHECK(true); CREATE POLICY worker_deleting_users ON product.users FOR UPDATE TO ${quoted} USING(status IN ('deleting','deleted')) WITH CHECK(status IN ('deleting','deleted'))`,
      );
    await client.query(
      `GRANT INSERT,DELETE ON product.account_deletions TO ${quoted}; GRANT INSERT(id,status,auth_issuer,auth_subject),DELETE ON product.users TO ${quoted}; GRANT UPDATE ON product.sessions,product.client_sessions TO ${quoted}`,
    );
    if (
      !(
        await client.query(
          "SELECT 1 FROM pg_policies WHERE schemaname='product' AND policyname='worker_restore_revocation' AND $1::name=ANY(roles)",
          [roleName],
        )
      ).rowCount
    )
      await client.query(
        `CREATE POLICY worker_restore_revocation ON product.users FOR UPDATE TO ${quoted} USING(EXISTS(SELECT 1 FROM product.account_deletions d WHERE d.user_id=users.id)) WITH CHECK(status IN ('deleting','deleted')); CREATE POLICY worker_restore_stub ON product.users FOR INSERT TO ${quoted} WITH CHECK(status='deleting' AND EXISTS(SELECT 1 FROM product.account_deletions d WHERE d.user_id=users.id)); CREATE POLICY worker_expired_user ON product.users FOR DELETE TO ${quoted} USING(status='deleted' AND EXISTS(SELECT 1 FROM product.account_deletions d WHERE d.user_id=users.id AND d.completed_at IS NOT NULL))`,
      );
    // Rehearsal fixtures share a role. Avoid taking ACCESS EXCLUSIVE locks on live
    // test tables merely to recreate identical policies while requests are running.
    const policies = await client.query(
      "SELECT policyname FROM pg_policies WHERE schemaname='product' AND policyname IN ('worker_queue_access','worker_user_status') AND $1::name=ANY(roles)",
      [roleName],
    );
    if (policies.rowCount !== 2)
      await client.query(
        `DROP POLICY IF EXISTS worker_queue_access ON product.jobs; CREATE POLICY worker_queue_access ON product.jobs TO ${quoted} USING(true) WITH CHECK(true); DROP POLICY IF EXISTS worker_user_status ON product.users; CREATE POLICY worker_user_status ON product.users FOR SELECT TO ${quoted} USING(true)`,
      );
    return { role: roleName };
  });
}
