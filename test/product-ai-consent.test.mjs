import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationFixture,
  seedCollection,
  isolationConfigured,
} from "./helpers/product-isolation-fixture.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";
import {
  aiConsent,
  updateAiConsent,
  AI_POLICY_VERSION,
} from "../src/product/privacy/consent.mjs";
import { createGenerationJob } from "../src/product/generation-jobs.mjs";
import {
  configureProductWorkerRole,
  createProductWorkerPool,
} from "../src/product/worker-role.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
import { privacyDocument } from "../src/product/privacy/policy.mjs";
test(
  "external AI defaults off, is owner-specific, and revoking consent cancels queued work",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    let worker;
    try {
      const collection = await seedCollection(f, f.a),
        tx = (u, fn) =>
          withUserTransaction(f.api, u.context, (c) => fn(c, u.context));
      assert.equal((await tx(f.a, aiConsent)).external_ai, false);
      const create = () =>
        tx(f.a, (c, u) =>
          createGenerationJob(c, u, {
            body: {
              kind: "image",
              note_id: String(collection.note.id),
              expected_version: 1,
            },
            key: randomUUID(),
          }),
        );
      await assert.rejects(create(), { code: "AI_CONSENT_REQUIRED" });
      await tx(f.a, (c, u) =>
        updateAiConsent(c, u, {
          body: { external_ai: true, policy_version: AI_POLICY_VERSION },
        }),
      );
      assert.equal((await tx(f.b, aiConsent)).external_ai, false);
      const job = await create();
      await tx(f.a, (c, u) =>
        updateAiConsent(c, u, {
          body: { external_ai: false, policy_version: AI_POLICY_VERSION },
        }),
      );
      await configureProductWorkerRole(
        f.admin,
        process.env.PRODUCT_WORKER_TEST_ROLE,
      );
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
      url.username = process.env.PRODUCT_WORKER_TEST_ROLE;
      worker = createProductWorkerPool({
        ...process.env,
        PRODUCT_WORKER_DATABASE_URL: url.toString(),
      });
      let called = false;
      const result = await runWorkerOnce(worker, {
        jobId: job.id,
        clock: () => new Date(Date.now() + 100),
        handlers: {
          image: {
            prepare: () => {
              called = true;
            },
            apply: () => {
              called = true;
            },
          },
        },
      });
      assert.equal(result.claimed, false);
      assert.equal(called, false);
      await assert.rejects(
        tx(f.a, (c, u) =>
          updateAiConsent(c, u, {
            body: { external_ai: true, policy_version: "old" },
          }),
        ),
        { code: "INVALID_REQUEST" },
      );
    } finally {
      await worker?.end();
      await f.close();
    }
  },
);
test("privacy page escapes operator data and refuses a production launch without contact", () => {
  assert.throws(() => privacyDocument({ NODE_ENV: "production" }));
  const html = privacyDocument({
    PRODUCT_PRIVACY_OPERATOR: "<script>bad</script>",
    PRODUCT_PRIVACY_CONTACT: "help@example.test",
  });
  assert.ok(!html.includes("<script>bad"));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /help@example.test/);
  assert.match(html, /\/delete-account/);
});

test("a closed owner installation needs no public email but cannot omit its owner restriction", () => {
  const env = { NODE_ENV: "production", PRODUCT_RELEASE_AUDIENCE: "owner_test" };
  assert.throws(() => privacyDocument(env), { code: "INVALID_RELEASE_CONFIG" });
  const html = privacyDocument({ ...env, PRODUCT_OWNER_AUTH_SUBJECT: "11111111-1111-4111-8111-111111111111" });
  assert.match(html, /Документ тестовой версии/);
  assert.doesNotMatch(html, /mailto:/);
});
test(
  "capture without AI consent still saves the word and never queues a provider request",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const { apiRequest } = await import("./helpers/product-api-request.mjs");
      const collection = await seedCollection(f, f.a);
      const result = await apiRequest(f, "POST", "/api/v1/captures", {
        body: {
          deck_id: String(collection.deck.id),
          word: "consent-example",
          assist: "ai",
        },
        key: randomUUID(),
      });
      assert.equal(result.status, 201);
      assert.equal(result.json().warning_code, "AI_CONSENT_REQUIRED");
      assert.equal(result.json().job_id, null);
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.cards WHERE user_id=$1 AND note_id=$2",
            [f.a.profile.id, result.json().note_id],
          )
        ).rows[0].n,
        4,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "revoking AI while a provider result is pending prevents its apply",
  { skip: !isolationConfigured },
  async () => {
    const { workerFixture } =
        await import("./helpers/product-worker-fixture.mjs"),
      { apiRequest } = await import("./helpers/product-api-request.mjs");
    const f = await workerFixture();
    let release, running;
    try {
      const id = randomUUID();
      await f.admin.query(
        "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,payload,available_at) VALUES($1,$2,'image',$1,'{}',now()-interval '1 second')",
        [id, f.a.profile.id],
      );
      let ready,
        applied = false;
      const entered = new Promise((r) => (ready = r)),
        hold = new Promise((r) => (release = r));
      running = runWorkerOnce(f.worker, {
        jobId: id,
        handlers: {
          image: {
            async prepare() {
              ready();
              await hold;
              return {};
            },
            async apply() {
              applied = true;
              return {};
            },
          },
        },
      });
      await Promise.race([
        entered,
        running.then((r) => assert.fail(JSON.stringify(r))),
      ]);
      const r = await apiRequest(f, "PATCH", "/api/v1/account/privacy", {
        body: { external_ai: false, policy_version: AI_POLICY_VERSION },
      });
      assert.equal(r.status, 200);
      release();
      await running;
      assert.equal(applied, false);
    } finally {
      release?.();
      await running?.catch(() => {});
      await f.close();
    }
  },
);
