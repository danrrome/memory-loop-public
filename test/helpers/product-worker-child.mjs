import { createProductWorkerPool } from "../../src/product/worker-role.mjs";
import { runWorkerOnce } from "../../src/product/worker-queue.mjs";
import { ankiImportHandler } from "../../src/product/anki-import.mjs";
const pool = createProductWorkerPool(),
  handler = ankiImportHandler({ mediaRoot: process.env.PRODUCT_MEDIA_ROOT });
try {
  await runWorkerOnce(pool, {
    jobId: process.env.SYNTHETIC_JOB_ID,
    handlers: {
      import: {
        ...handler,
        prepare: async (ctx) => {
          const value = await handler.prepare(ctx);
          process.send({ ready: true });
          await new Promise(() => {});
          return value;
        },
      },
    },
  });
} finally {
  await pool.end();
}
