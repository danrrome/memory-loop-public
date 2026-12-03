import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "only the approved interface resource is public; private uploads retain provenance and expiring owner tickets",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    f.mediaRoot = await mkdtemp(join(tmpdir(), "memory-loop-media-boundary-"));
    try {
      const publicFile = await apiRequest(
        f,
        "GET",
        "/api/v1/public-assets/brand",
        { token: null },
      );
      assert.equal(publicFile.status, 200);
      assert.equal(publicFile.headers["Content-Type"], "image/png");
      assert.match(publicFile.headers["Cache-Control"], /^public/);
      const bytes = publicFile.data,
        upload = await apiRequest(f, "POST", "/api/v1/media", {
          binary: bytes,
          headers: { "content-type": "image/png" },
        });
      assert.equal(upload.status, 201);
      const id = upload.json().id;
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/public-assets/" + id, {
            token: null,
          })
        ).status,
        404,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/media/" + id, { token: null }))
          .status,
        401,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/media/" + id, { token: "b" }))
          .status,
        404,
      );
      const meta = (await apiRequest(f, "GET", "/api/v1/media/" + id)).json();
      assert.deepEqual(meta.provenance, {
        source: "upload",
        rights: "user_provided_private",
      });
      assert.equal("storage_key" in meta, false);
      const now = new Date(),
        ticket = (
          await apiRequest(f, "GET", `/api/v1/media/${id}/download`, {
            clock: () => now,
          })
        ).json();
      assert.equal(
        (
          await apiRequest(f, "GET", ticket.url, {
            clock: () => new Date(now.getTime() + 60001),
          })
        ).status,
        404,
      );
      const valid = await apiRequest(f, "GET", ticket.url, {
        clock: () => now,
      });
      assert.deepEqual(valid.data, bytes);
      assert.equal(valid.headers["Cache-Control"], "private, no-store");
      await writeFile(
        join(f.mediaRoot, "private", f.a.context.userId, id),
        Buffer.alloc(bytes.length),
      );
      assert.equal(
        (await apiRequest(f, "GET", ticket.url, { clock: () => now })).status,
        404,
      );
    } finally {
      await rm(f.mediaRoot, { recursive: true, force: true });
      await f.close();
    }
  },
);
