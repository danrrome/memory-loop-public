import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  workerConfigured,
  workerFixture,
} from "./helpers/product-worker-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { runWorkerOnce, claimJob } from "../src/product/worker-queue.mjs";
test(
  "owner job list survives navigation; cancellation prevents queued and running writes",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture();
    try {
      const add = async () => {
        const id = randomUUID();
        await f.admin.query(
          "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,available_at) VALUES($1,$2,'import',$3,now()-interval '1 second')",
          [id, f.a.context.userId, randomUUID()],
        );
        return id;
      };
      const queued = await add();
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/jobs/" + queued, { token: "b" }))
          .status,
        404,
      );
      assert.equal(
        (
          await apiRequest(f, "DELETE", "/api/v1/jobs/" + queued, {
            token: "b",
          })
        ).status,
        404,
      );
      assert.equal(
        (await apiRequest(f, "DELETE", "/api/v1/jobs/" + queued)).json().status,
        "cancelled",
      );
      assert.equal(await claimJob(f.worker, { jobId: queued }), null);
      const running = await add();
      let applied = false;
      const result = await runWorkerOnce(f.worker, {
        jobId: running,
        handlers: {
          import: {
            prepare: async () => {
              assert.equal(
                (
                  await apiRequest(f, "DELETE", "/api/v1/jobs/" + running)
                ).json().cancel_requested,
                true,
              );
              return {};
            },
            apply: async () => {
              applied = true;
              return {};
            },
          },
        },
      });
      assert.equal(result.status, "cancelled");
      assert.equal(applied, false);
      const done = await add();
      await runWorkerOnce(f.worker, {
        jobId: done,
        handlers: {
          import: {
            prepare: async () => ({}),
            apply: async () => ({ imported: 1 }),
          },
        },
      });
      assert.equal(
        (await apiRequest(f, "DELETE", "/api/v1/jobs/" + done)).status,
        409,
      );
      const list = (await apiRequest(f, "GET", "/api/v1/jobs")).json();
      assert.equal(list.items.length, 3);
      assert.equal(
        list.items.some((j) => "lease_token" in j || "payload" in j),
        false,
      );
      assert.deepEqual(
        (await apiRequest(f, "GET", "/api/v1/jobs", { token: "b" })).json()
          .items,
        [],
      );
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/jobs?cursor=" + done, {
            token: "b",
          })
        ).status,
        404,
      );
    } finally {
      await f.close();
    }
  },
);
