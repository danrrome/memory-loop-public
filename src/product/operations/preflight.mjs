import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { environmentLayout } from "./environments.mjs";
import { productAuthConfig, productReleaseConfig } from "../auth/config.mjs";
import { productDatabaseConfig } from "../database.mjs";
export function configurationReadiness(
  env,
  kind = "api",
  { allowPaused = false } = {},
) {
  const blockers = [];
  let release;
  try { release = productReleaseConfig(env); }
  catch { blockers.push("RELEASE_CONFIGURATION"); }
  const writeMode = env.PRODUCT_WRITE_MODE || "bootstrap";
  const owner = release?.audience === 'owner_test' && writeMode === 'owner';
  if (!["bootstrap", "normal", "frozen"].includes(writeMode) && !owner)
    blockers.push("WRITE_MODE_CONFIGURATION");
  if (kind === "worker" && writeMode !== "normal" && !owner && !allowPaused)
    blockers.push("WORKER_PAUSED");
  let layout;
  try {
    layout = environmentLayout(
      env.PRODUCT_ENVIRONMENT,
      new URL(env.PRODUCT_PUBLIC_API_URL).hostname,
    );
  } catch {
    blockers.push("ENVIRONMENT_CONFIGURATION");
  }
  const required =
    kind === "worker"
      ? ["PRODUCT_WORKER_DATABASE_URL", "SUPABASE_URL", ...(owner ? [] : ["SUPABASE_SECRET_KEY"])]
      : [
          "PRODUCT_RUNTIME_DATABASE_URL",
          "SUPABASE_URL",
          "SUPABASE_PUBLISHABLE_KEY",
          "PRODUCT_CURSOR_SECRET",
          "PRODUCT_MEDIA_TOKEN_SECRET",
          "PRODUCT_CLIENT_SESSION_SECRET",
        ];
  for (const key of required) if (!env[key]?.trim()) blockers.push(key);
  if (kind === "api" && release?.audience !== "owner_test" && !env.PRODUCT_PRIVACY_CONTACT?.trim())
    blockers.push("PRODUCT_PRIVACY_CONTACT");
  if (kind === "api") {
    try {
      productAuthConfig(env);
    } catch {
      blockers.push("AUTH_CONFIGURATION");
    }
    for (const key of [
      "PRODUCT_CURSOR_SECRET",
      "PRODUCT_MEDIA_TOKEN_SECRET",
      "PRODUCT_CLIENT_SESSION_SECRET",
    ])
      if ((env[key] || "").length < 32) blockers.push(key);
  }
  if (layout) {
    try {
      const c = productDatabaseConfig({
        ...env,
        PRODUCT_DATABASE_URL:
          env[
            kind === "worker"
              ? "PRODUCT_WORKER_DATABASE_URL"
              : "PRODUCT_RUNTIME_DATABASE_URL"
          ],
      });
      if (
        c.database !== layout.database ||
        c.user !== (kind === "worker" ? layout.workerRole : layout.apiRole) ||
        !["127.0.0.1", "localhost", "::1"].includes(c.host)
      )
        blockers.push("DATABASE_TARGET");
    } catch {
      blockers.push("DATABASE_CONFIGURATION");
    }
    if (
      env.PRODUCT_PUBLIC_API_URL !== layout.publicApiUrl ||
      env.PRODUCT_MEDIA_ROOT !== layout.mediaRoot ||
      env.PRODUCT_DELETION_LEDGER_ROOT !== layout.ledgerRoot ||
      env.PRODUCT_BACKUP_ROOT !== layout.backupRoot
    )
      blockers.push("PATH_CONFIGURATION");
    if (
      env.PRODUCT_HOST !== "127.0.0.1" ||
      Number(env.PRODUCT_PORT) !== layout.port
    )
      blockers.push("LISTENER_CONFIGURATION");
  }
  if (owner && env.PRODUCT_ACCOUNT_DELETION_ENABLED !== 'false') blockers.push('OWNER_DELETION_MUST_BE_DISABLED');
  if (!owner && env.PRODUCT_ACCOUNT_DELETION_ENABLED !== "true")
    blockers.push("ACCOUNT_DELETION_REQUIRED");
  return {
    ok: blockers.length === 0,
    environment: layout?.name || null,
    kind,
    blockers: [...new Set(blockers)],
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const kind = process.argv[2];
  if (!["api", "worker"].includes(kind)) process.exitCode = 2;
  else {
    const result = configurationReadiness(process.env, kind);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  }
}
