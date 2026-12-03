import { assertSchemaCompatible } from "./operations/compatibility.mjs";
import {
  reconcileDeletionLedger,
  pruneDeletionLedger,
} from "./privacy/ledger.mjs";
import { pruneProductBackups } from "./privacy/backup-policy.mjs";
import { privacyConfig } from "./privacy/deletion.mjs";
import { processNextDeletion } from "./privacy/processor.mjs";
import { providerDeletion } from "./privacy/provider-delete.mjs";
import { collectExportGarbage } from "./privacy/files.mjs";
import { exportHandler } from "./privacy/exports.mjs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createProductWorkerPool, assertWorkerRole } from "./worker-role.mjs";
import { ankiImportHandler } from "./anki-import.mjs";
import { batchHandlers } from "./batch-handlers.mjs";
import { runWorkerOnce } from "./worker-queue.mjs";
import { collectPrivateGarbage } from "./media-cleanup.mjs";
export async function runProductWorker({
  env = process.env,
  once = false,
  cleanup = false,
  signal,
  log = console.log,
} = {}) {
  const pool = createProductWorkerPool(env),
    mediaRoot = env.PRODUCT_MEDIA_ROOT,
    privacy = privacyConfig(env),
    deleteProvider = privacy.enabled ? providerDeletion(env) : null;
  try {
    const c = await pool.connect();
    try {
      await assertWorkerRole(c);
    } finally {
      c.release();
    }
    await assertSchemaCompatible(pool);
    if (cleanup) {
      log(JSON.stringify(await collectPrivateGarbage(pool, { mediaRoot })));
      log(
        JSON.stringify({
          expired_exports: await collectExportGarbage(pool, { mediaRoot }),
        }),
      );
      return;
    }
    const handlers = {
      export: exportHandler({ mediaRoot }),
      import: ankiImportHandler({ mediaRoot }),
      ...batchHandlers({ mediaRoot }),
    };
    let lastCleanup = 0;
    do {
      if (Date.now() - lastCleanup > 60000) {
        await collectExportGarbage(pool, { mediaRoot });
        if (privacy.enabled) {
          await reconcileDeletionLedger(pool, {
            ledgerRoot: privacy.ledgerRoot,
            mediaRoot,
          });
          if (env.PRODUCT_BACKUP_ROOT) {
            await pruneProductBackups(env.PRODUCT_BACKUP_ROOT, { apply: true });
            await pruneDeletionLedger(pool, { ledgerRoot: privacy.ledgerRoot });
          }
        }
        lastCleanup = Date.now();
      }
      if (privacy.enabled) {
        const deletion = await processNextDeletion(pool, {
          mediaRoot,
          deleteProvider,
        });
        if (deletion) {
          log(JSON.stringify({ account_deletion: deletion.status }));
          if (once) break;
        }
      }
      const r = await runWorkerOnce(pool, { handlers });
      if (r.claimed)
        log(
          JSON.stringify({
            job_id: r.id,
            status: r.status,
            error_code: r.error_code || null,
          }),
        );
      if (once) break;
      if (!r.claimed) await delay(1000, undefined, { signal }).catch(() => {});
    } while (!signal?.aborted);
  } finally {
    await pool.end();
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const stop = new AbortController();
  process.once("SIGTERM", () => stop.abort());
  process.once("SIGINT", () => stop.abort());
  // Finish the current bounded operation, then stop claiming. Forced termination is recovered by its lease.
  runProductWorker({
    once: process.argv.includes("--once"),
    cleanup: process.argv.includes("--cleanup"),
    signal: stop.signal,
  }).catch(() => {
    console.error(
      "Product worker unavailable. Check its role, database and storage configuration.",
    );
    process.exitCode = 1;
  });
}
