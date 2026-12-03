import { ProductDatabaseError } from "../database.mjs";
export function environmentLayout(name, hostname) {
  if (!["staging", "production"].includes(name))
    throw new ProductDatabaseError("INVALID_ENVIRONMENT");
  if (
    typeof hostname !== "string" ||
    !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname) ||
    hostname.length > 253
  )
    throw new ProductDatabaseError("INVALID_DEPLOY_HOST");
  const service = `memory-loop-${name}`,
    role = `ml_${name}`;
  return Object.freeze({
    name,
    hostname,
    service,
    user: service,
    root: `/opt/${service}`,
    state: `/var/lib/${service}`,
    mediaRoot: `/var/lib/${service}/media`,
    ledgerRoot: `/var/lib/${service}-deletions`,
    backupRoot: `/var/backups/${service}`,
    configRoot: `/etc/${service}`,
    database: `memory_loop_${name}`,
    apiRole: `${role}_api`,
    workerRole: `${role}_worker`,
    migrationRole: `${role}_migrator`,
    port: name === "staging" ? 8876 : 8877,
    publicApiUrl: `https://${hostname}/api/v1`,
  });
}
export function deploymentEnvironments(value) {
  if (value?.version !== 1 || !value.staging || !value.production)
    throw new ProductDatabaseError("INVALID_DEPLOY_CONFIG");
  const layouts = ["staging", "production"].map((name) =>
    environmentLayout(name, value[name].hostname),
  );
  if (layouts[0].hostname === layouts[1].hostname)
    throw new ProductDatabaseError("ENVIRONMENTS_NOT_SEPARATE");
  return layouts;
}
