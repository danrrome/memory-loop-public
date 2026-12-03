import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  workerFixture,
  workerConfigured,
} from "./helpers/product-worker-fixture.mjs";
import { seedCollection } from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { batchHandlers } from "../src/product/batch-handlers.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
import { reviewedFixture } from "./helpers/reviewed-vocabulary.mjs";
const audio = async () => ({
  bytes: Buffer.from("ID3synthetic-audio"),
  mime: "audio/mpeg",
  model: "synthetic",
});
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=",
  "base64",
);
function reviewed(word) {
  const r = reviewedFixture({ word });
  return {
    ...r,
    HintEN: r.hint_en,
    reviewed_fields: r,
    quality_review: JSON.parse(r.fields_json).QualityReview,
    ai_used: true,
    sources: ["synthetic"],
  };
}
test(
  "100-item batches checkpoint each result, sample three, resume without duplicate notes, isolate owners and regenerate only images",
  { skip: !workerConfigured },
  async () => {
    const previous = process.env.PRODUCT_GENERATION_DAILY_UNITS;
    process.env.PRODUCT_GENERATION_DAILY_UNITS = "1500";
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "batch-test-"));
    f.mediaRoot = root;
    try {
      const seeded = await seedCollection(f, f.a),
        path = "/api/v1/batches",
        headers = { "idempotency-key": randomUUID() },
        body = {
          deck_id: seeded.deck.id,
          words: Array.from({ length: 100 }, (_, i) => "target" + i),
          mode: "generate",
          style: "Naruto watercolour",
        };
      const created = await apiRequest(f, "POST", path, { body, headers });
      assert.equal(created.status, 201, created.data.toString());
      const id = created.json().id;
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/jobs", {
            body: {
              kind: "image",
              note_id: created.json().items[0].id,
              expected_version: 1,
            },
          })
        ).status,
        409,
      );
      assert.equal(
        (await apiRequest(f, "POST", path, { body, headers })).json().id,
        id,
      );
      assert.equal(
        (await apiRequest(f, "GET", path + "/" + id, { token: "b" })).status,
        404,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/study/next")).json().counters.new,
        3,
      );
      const sample = await apiRequest(f, "POST", path + "/" + id + "/run", {
        body: { sample: true },
      });
      assert.equal(sample.status, 202, sample.data.toString());
      assert.equal(sample.json().submitted, 3);
      const handlers = batchHandlers({
        mediaRoot: root,
        providers: {
          audio,
          dictionary: async (p) => reviewed(p.word),
          image: async () => ({
            bytes: png,
            mime: "image/png",
            model: "synthetic",
          }),
        },
      });
      const run = (jobId) =>
        runWorkerOnce(f.worker, {
          jobId,
          handlers,
          clock: () => new Date(Date.now() + 10000),
        });
      for (let i = 0; i < 9; i++)
        assert.equal((await run()).status, "completed");
      const partial = (await apiRequest(f, "GET", path + "/" + id)).json();
      assert.equal(partial.items.filter((i) => i.status === "ready").length, 3);
      const before = (
        await f.admin.query(
          "SELECT count(*)::int n FROM product.notes WHERE user_id=$1",
          [f.a.context.userId],
        )
      ).rows[0].n;
      const resume = await apiRequest(f, "POST", path + "/" + id + "/run", {
        body: {},
      });
      assert.equal(resume.status, 202, resume.data.toString());
      assert.equal(resume.json().submitted, 97);
      const repeat = await apiRequest(f, "POST", path + "/" + id + "/run", {
        body: {},
      });
      assert.equal(repeat.json().submitted, 0);
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.notes WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rows[0].n,
        before,
      );
      // Process all remaining stages. Their exact scheduling order may differ but
      // no provider request is repeated and each input retains one note/four cards.
      for (let i = 0; i < 291; i++)
        assert.equal((await run()).status, "completed");
      const complete = (await apiRequest(f, "GET", path + "/" + id)).json();
      assert.equal(
        complete.items.filter((i) => i.status === "ready").length,
        100,
      );
      const note = complete.items[0],
        saved = (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
            [note.id],
          )
        ).rows;
      const regenerate = await apiRequest(f, "POST", path + "/" + id + "/run", {
        body: { regenerate_ids: [note.id], style: "Renaissance" },
      });
      assert.equal(regenerate.status, 202, regenerate.data.toString());
      assert.equal(regenerate.json().submitted, 1);
      assert.equal((await run()).status, "completed");
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
            [note.id],
          )
        ).rows,
        saved,
      );
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
      if (previous === undefined)
        delete process.env.PRODUCT_GENERATION_DAILY_UNITS;
      else process.env.PRODUCT_GENERATION_DAILY_UNITS = previous;
    }
  },
);
test(
  "frames are matched by subtitle content, unmatched targets stay red and cannot enter study",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "batch-upload-"));
    f.mediaRoot = root;
    try {
      const seeded = await seedCollection(f, f.a),
        b = await apiRequest(f, "POST", "/api/v1/batches", {
          body: {
            deck_id: seeded.deck.id,
            words: ["orchard", "missing"],
            mode: "upload",
            expected_images: 1,
          },
        });
      assert.equal(b.status, 201, b.data.toString());
      const id = b.json().id;
      const upload = await apiRequest(f, "POST", "/api/v1/media", {
        binary: png,
        headers: { "content-type": "image/png" },
      });
      assert.equal(upload.status, 201);
      const a = upload.json().id;
      assert.equal(
        (
          await apiRequest(f, "POST", `/api/v1/batches/${id}/images`, {
            body: { ordinal: 0, asset_id: a },
          })
        ).status,
        200,
      );
      assert.equal(
        (await apiRequest(f, "POST", `/api/v1/batches/${id}/run`, { body: {} }))
          .status,
        202,
      );
      const handlers = batchHandlers({
        mediaRoot: root,
        recognize: async () => "We visit the orchard.",
        match: async (words) =>
          words.map((w) => ({
            item_id: w.item_id,
            image_id: w.word === "orchard" ? a : "",
            quote: w.word === "orchard" ? "orchard" : "",
          })),
        providers: { audio, dictionary: async (p) => reviewed(p.word) },
      });
      const states = [];
      for (let i = 0; i < 6; i++)
        states.push(
          await runWorkerOnce(f.worker, {
            handlers,
            clock: () => new Date(Date.now() + 10000),
          }),
        );
      assert.equal(states.filter((r) => r.status === "completed").length, 5);
      assert.equal(
        states.find((r) => r.status === "failed")?.error_code,
        "NO_APPROVED_NOTE",
      );
      const result = (
        await apiRequest(f, "GET", `/api/v1/batches/${id}`)
      ).json();
      assert.equal(result.items[0].status, "ready");
      assert.equal(result.items[0].image.asset_id, a);
      assert.equal(result.items[1].inactive_reason, "CONTEXT_REQUIRED");
      const queue = (await apiRequest(f, "GET", "/api/v1/study/next")).json();
      assert.notEqual(queue.card?.note_id, result.items[1].id);
      const cards = (await apiRequest(f, "GET", "/api/v1/cards"))
        .json()
        .items.filter((c) => c.note_id === result.items[1].id);
      assert.equal(cards.length, 1);
      assert.equal(cards[0].inactive_reason, "CONTEXT_REQUIRED");
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
test(
  "provider credit exhaustion pauses remaining jobs, explicit resume retains completed notes",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "batch-credit-"));
    f.mediaRoot = root;
    try {
      const seeded = await seedCollection(f, f.a),
        b = (
          await apiRequest(f, "POST", "/api/v1/batches", {
            body: {
              deck_id: seeded.deck.id,
              words: ["orchard", "sunlit", "ripple"],
              mode: "none",
            },
          })
        ).json();
      assert.equal(
        (
          await apiRequest(f, "POST", `/api/v1/batches/${b.id}/run`, {
            body: {},
          })
        ).status,
        202,
      );
      let calls = 0,
        exhausted = true;
      const handlers = batchHandlers({
        mediaRoot: root,
        providers: {
          audio,
          dictionary: async (p, ctx) => {
            calls++;
            await ctx.beginExternal();
            if (exhausted && calls === 2) {
              const e = Error("synthetic credits");
              e.code = "insufficient_quota";
              throw e;
            }
            return reviewed(p.word);
          },
        },
      });
      const run = () =>
        runWorkerOnce(f.worker, {
          handlers,
          clock: () => new Date(Date.now() + 10000),
        });
      assert.equal((await run()).status, "completed");
      assert.equal((await run()).status, "completed");
      assert.equal((await run()).error_code, "AI_CREDITS_EXHAUSTED");
      assert.equal((await run()).claimed, false);
      let state = (
        await apiRequest(f, "GET", `/api/v1/batches/${b.id}`)
      ).json();
      assert.equal(state.blocked_reason, "AI_CREDITS_EXHAUSTED");
      assert.equal(state.items[0].status, "ready");
      assert.equal(state.items[1].inactive_reason, "AI_CREDITS_EXHAUSTED");
      exhausted = false;
      assert.equal(
        (
          await apiRequest(f, "POST", `/api/v1/batches/${b.id}/run`, {
            body: {},
          })
        ).status,
        202,
      );
      for (let i = 0; i < 4; i++)
        assert.equal((await run()).status, "completed");
      state = (await apiRequest(f, "GET", `/api/v1/batches/${b.id}`)).json();
      assert.equal(state.items.filter((i) => i.status === "ready").length, 3);
      assert.equal(calls, 4);
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
test(
  "image failure resumes only image generation and keeps the text checkpoint and card schedules",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "batch-image-retry-"));
    f.mediaRoot = root;
    try {
      const seeded = await seedCollection(f, f.a),
        b = (
          await apiRequest(f, "POST", "/api/v1/batches", {
            body: {
              deck_id: seeded.deck.id,
              words: ["orchard"],
              mode: "generate",
              style: "Renaissance",
            },
          })
        ).json();
      await apiRequest(f, "POST", `/api/v1/batches/${b.id}/run`, { body: {} });
      let texts = 0,
        fail = true;
      const handlers = batchHandlers({
        mediaRoot: root,
        providers: {
          audio,
          dictionary: async (p) => {
            texts++;
            return reviewed(p.word);
          },
          image: async () => {
            if (fail) throw Error("synthetic failure");
            return { bytes: png, mime: "image/png", model: "synthetic" };
          },
        },
      });
      const run = () =>
        runWorkerOnce(f.worker, {
          handlers,
          clock: () => new Date(Date.now() + 10000),
        });
      assert.equal((await run()).status, "completed");
      assert.equal((await run()).status, "completed");
      assert.equal((await run()).status, "failed");
      const checkpoint = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
          [b.items[0].id],
        )
      ).rows;
      fail = false;
      await apiRequest(f, "POST", `/api/v1/batches/${b.id}/run`, { body: {} });
      assert.equal((await run()).status, "completed");
      assert.equal(texts, 1);
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
            [b.items[0].id],
          )
        ).rows,
        checkpoint,
      );
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
test(
  "repair replaces an inactive frame on the same note without making another set of cards",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "batch-repair-"));
    f.mediaRoot = root;
    try {
      const seeded = await seedCollection(f, f.a),
        b = (
          await apiRequest(f, "POST", "/api/v1/batches", {
            body: { deck_id: seeded.deck.id, words: ["orchard"], mode: "none" },
          })
        ).json(),
        note = b.items[0];
      const before = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
          [note.id],
        )
      ).rows;
      const asset = (
        await apiRequest(f, "POST", "/api/v1/media", {
          binary: png,
          headers: { "content-type": "image/png" },
        })
      ).json();
      const job = await apiRequest(
        f,
        "POST",
        `/api/v1/notes/${note.id}/repair`,
        { body: { asset_id: asset.id, expected_version: note.version } },
      );
      assert.equal(job.status, 202, job.data.toString());
      const handlers = batchHandlers({
        mediaRoot: root,
        providers: { audio, dictionary: async () => reviewed("orchard") },
      });
      const result = await runWorkerOnce(f.worker, {
        jobId: job.json().id,
        handlers,
        clock: () => new Date(Date.now() + 10000),
      });
      assert.equal(result.status, "completed", JSON.stringify(result));
      assert.equal(
        (
          await runWorkerOnce(f.worker, {
            handlers,
            clock: () => new Date(Date.now() + 10000),
          })
        ).status,
        "completed",
      );
      const fixed = (
        await apiRequest(f, "GET", `/api/v1/notes/${note.id}`)
      ).json();
      assert.equal(fixed.inactive_reason, "");
      assert.ok(fixed.fields.image.includes(asset.id));
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
            [note.id],
          )
        ).rows,
        before,
      );
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "explicit resume after re-enabling AI replaces cancelled unstarted stages",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "batch-consent-"));
    f.mediaRoot = root;
    try {
      const seeded = await seedCollection(f, f.a),
        b = (
          await apiRequest(f, "POST", "/api/v1/batches", {
            body: { deck_id: seeded.deck.id, words: ["orchard"], mode: "none" },
          })
        ).json();
      assert.equal(
        (
          await apiRequest(f, "POST", `/api/v1/batches/${b.id}/run`, {
            body: {},
          })
        ).status,
        202,
      );
      for (const allowed of [false, true])
        assert.equal(
          (
            await apiRequest(f, "PATCH", "/api/v1/account/privacy", {
              body: { external_ai: allowed, policy_version: "2026-10-19" },
            })
          ).status,
          200,
        );
      const resumed = await apiRequest(
        f,
        "POST",
        `/api/v1/batches/${b.id}/run`,
        { body: {} },
      );
      assert.equal(resumed.status, 202);
      assert.equal(resumed.json().submitted, 1);
      const handlers = batchHandlers({
        mediaRoot: root,
        providers: { audio, dictionary: async (p) => reviewed(p.word) },
      });
      for (let i = 0; i < 2; i++)
        assert.equal(
          (
            await runWorkerOnce(f.worker, {
              handlers,
              clock: () => new Date(Date.now() + 10000),
            })
          ).status,
          "completed",
        );
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/batches/${b.id}`)).json().items[0]
          .status,
        "ready",
      );
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
