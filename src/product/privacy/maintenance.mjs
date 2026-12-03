import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { createProductWorkerPool } from "../worker-role.mjs";
import { privacyConfig } from "./deletion.mjs";
import {
  assertPrivacyRestoreReady,
  reconcileDeletionLedger,
} from "./ledger.mjs";
import {
  validateBackupManifest,
  pruneProductBackups,
} from "./backup-policy.mjs";
export async function privacyMaintenance(args, env = process.env) {
  const [mode = "check", ...flags] = args;
  if (mode === "verify-backup") {
    if (flags.length !== 1) throw Error("Provide one backup manifest path");
    const raw = await readFile(flags[0], "utf8");
    if (raw.length > 8192) throw Error("Manifest too large");
    validateBackupManifest(JSON.parse(raw));
    return { valid: true, max_backup_age_days: 30 };
  }
  if (
    !["check", "reconcile", "prune-backups"].includes(mode) ||
    flags.some((f) => f !== "--apply")
  )
    throw Error(
      "Use check, reconcile [--apply], prune-backups [--apply], or verify-backup MANIFEST",
    );
  if (mode === "prune-backups")
    return pruneProductBackups(env.PRODUCT_BACKUP_ROOT, {
      apply: flags.includes("--apply"),
    });
  const pool = createProductWorkerPool(env),
    privacy = privacyConfig(env);
  try {
    if (!privacy.enabled) throw Error("Account deletion is not configured");
    if (mode === "reconcile" && flags.includes("--apply"))
      return {
        reconciled: await reconcileDeletionLedger(pool, {
          ledgerRoot: privacy.ledgerRoot,
          mediaRoot: env.PRODUCT_MEDIA_ROOT,
        }),
      };
    await assertPrivacyRestoreReady(pool, privacy);
    return { ready: true, changed: false };
  } finally {
    await pool.end();
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  privacyMaintenance(process.argv.slice(2))
    .then((r) => console.log(JSON.stringify(r)))
    .catch(() => {
      console.error(
        "Privacy check failed. Keep the service stopped and verify its ledger, backup age and configuration.",
      );
      process.exitCode = 1;
    });
