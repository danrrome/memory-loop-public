import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "uploads and queued imports accept only their owners assets and decks",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    f.mediaRoot = await mkdtemp(join(tmpdir(), "memory-loop-upload-"));
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b),
        key = randomUUID(),
        zip = Buffer.from([80, 75, 3, 4, 0, 0]);
      const uploaded = await apiRequest(f, "POST", "/api/v1/media", {
        binary: zip,
        headers: { "content-type": "application/zip", "idempotency-key": key },
      });
      assert.equal(uploaded.status, 201);
      const repeat = await apiRequest(f, "POST", "/api/v1/media", {
        binary: zip,
        headers: { "content-type": "application/zip", "idempotency-key": key },
      });
      assert.deepEqual(repeat.json(), uploaded.json());
      const asset = uploaded.json().id;
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/imports", {
            token: "b",
            body: { deck_id: b.deck.id, asset_id: asset },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/imports", {
            body: { deck_id: b.deck.id, asset_id: asset },
          })
        ).status,
        404,
      );
      const job = await apiRequest(f, "POST", "/api/v1/imports", {
        body: { deck_id: a.deck.id, asset_id: asset },
      });
      assert.equal(job.status, 202);
      assert.equal(job.json().status, "queued");
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/media", {
            binary: Buffer.from("not PNG"),
            headers: { "content-type": "image/png" },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/media", {
            binary: zip,
            headers: {
              "content-type": "application/zip",
              "content-length": String(65 * 1024 * 1024),
            },
          })
        ).status,
        413,
      );
    } finally {
      await rm(f.mediaRoot, { recursive: true, force: true });
      await f.close();
    }
  },
);
