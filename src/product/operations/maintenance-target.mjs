import { ProductDatabaseError } from "../database.mjs";
import { environmentLayout } from "./environments.mjs";
const approved = new WeakSet();
export function maintenanceTarget(environment, hostname) {
  const target = environmentLayout(environment, hostname);
  approved.add(target);
  return target;
}
export async function assertMaintenanceDatabase(c, target) {
  if (!approved.has(target))
    throw new ProductDatabaseError("MAINTENANCE_TARGET_REQUIRED");
  const {
    rows: [r],
  } =
    await c.query(`SELECT current_database() AS database,current_user AS role,host(inet_server_addr()) AS address,
 pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()`);
  if (
    r.database !== target.database ||
    r.role !== target.migrationRole ||
    r.owner !== target.migrationRole ||
    ![null, "127.0.0.1", "::1"].includes(r.address)
  )
    throw new ProductDatabaseError("MAINTENANCE_TARGET_MISMATCH");
  return target;
}
