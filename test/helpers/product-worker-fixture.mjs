import {
  isolationFixture,
  isolationConfigured,
} from "./product-isolation-fixture.mjs";
import {
  configureProductWorkerRole,
  createProductWorkerPool,
} from "../../src/product/worker-role.mjs";
export const workerConfigured =
  isolationConfigured && !!process.env.PRODUCT_WORKER_TEST_ROLE;
export async function workerFixture() {
  const f = await isolationFixture();
  try {
    await f.admin.query(
      "UPDATE product.user_settings SET external_ai_allowed=true,ai_consent_version='2026-10-19',ai_consent_at=now() WHERE user_id=ANY($1::uuid[])",
      [[f.a.profile.id, f.b.profile.id]],
    );
    await configureProductWorkerRole(
      f.admin,
      process.env.PRODUCT_WORKER_TEST_ROLE,
    );
    const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
    url.username = process.env.PRODUCT_WORKER_TEST_ROLE;
    const worker = createProductWorkerPool({
      ...process.env,
      PRODUCT_WORKER_DATABASE_URL: url.toString(),
    });
    return {
      ...f,
      worker,
      async close() {
        await worker.end();
        await f.close();
      },
    };
  } catch (error) {
    await f.close();
    throw error;
  }
}
