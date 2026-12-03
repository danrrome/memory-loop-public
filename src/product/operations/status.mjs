import { createProductPool } from "../database.mjs";
import { assertSchemaCompatible } from "./compatibility.mjs";
export async function operationStatus(pool) {
  const role = (
    await pool.query(
      "SELECT rolsuper OR rolbypassrls AS full FROM pg_roles WHERE rolname=current_user",
    )
  ).rows[0];
  if (!role?.full) throw Error("OPERATIONS_ADMIN_REQUIRED");
  const schema = await assertSchemaCompatible(pool);
  const jobs = (
    await pool.query(
      "SELECT status,count(*)::int AS count FROM product.jobs GROUP BY status ORDER BY status",
    )
  ).rows;
  const stale = (
    await pool.query(
      "SELECT count(*)::int AS count FROM product.jobs WHERE status='running' AND lease_until<now() ",
    )
  ).rows[0].count;
  const usage = (
    await pool.query(
      "SELECT count(*)::int AS tasks,COALESCE(sum(units),0)::int AS units FROM product.generation_usage WHERE created_at>now()-interval '24 hours'",
    )
  ).rows[0];
  return {
    ok: true,
    schema,
    jobs,
    expired_leases: stale,
    generation_last_24h: usage,
    cost_unit: "internal-quota-unit-not-currency",
  };
}
if (process.argv[1]?.endsWith("/operations/status.mjs")) {
  const pool = createProductPool();
  try {
    console.log(JSON.stringify(await operationStatus(pool)));
  } catch {
    console.error(
      JSON.stringify({ ok: false, code: "OPERATIONS_STATUS_UNAVAILABLE" }),
    );
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
