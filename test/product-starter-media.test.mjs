import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allowedPack,
  listStarterPacks,
  packDigest,
} from "../src/product/starter/catalog.mjs";
import { starterMediaBytes } from "../src/product/starter/media.mjs";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
const pack = allowedPack("english-everyday", "1.1.0");
test("every bundled media file has reviewed provenance, matching hash and usable signal", async () => {
  assert.equal(listStarterPacks().items.length, 1);
  assert.equal(listStarterPacks().items[0].version, "1.1.0");
  let count = 0;
  for (const item of pack.items)
    for (const a of item.media) {
      const bytes = await starterMediaBytes(pack, a);
      count++;
      assert.equal(a.rights.status, "approved");
      assert.ok(a.rights.notice.length > 20);
      if (a.kind === "image") {
        assert.equal(bytes.subarray(1, 4).toString(), "PNG");
        assert.equal(bytes.readUInt32BE(16), 640);
        assert.equal(bytes.readUInt32BE(20), 400);
      } else {
        assert.equal(bytes.subarray(0, 4).toString(), "RIFF");
        assert.equal(bytes.subarray(8, 12).toString(), "WAVE");
        const sampleRate = bytes.readUInt32LE(24);
        assert.equal(bytes.readUInt16LE(34), 16);
        const length = bytes.readUInt32LE(40);
        assert.ok(length / sampleRate / 2 > 0.3 && length / sampleRate / 2 < 8);
        let max = 0;
        for (let i = 44; i < bytes.length - 1; i += 2)
          max = Math.max(max, Math.abs(bytes.readInt16LE(i)));
        assert.ok(max > 1000 && max < 32767);
      }
    }
  assert.equal(count, 11);
  await assert.rejects(() =>
    starterMediaBytes(pack, {
      ...pack.items[0].media[0],
      file: "../../private.wav",
    }),
  );
  await assert.rejects(() =>
    starterMediaBytes(pack, {
      ...pack.items[0].media[0],
      sha256: "0".repeat(64),
    }),
  );
});
test(
  "starter media becomes separate private copies and appears only on appropriate card sides",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    f.mediaRoot = await mkdtemp(join(tmpdir(), "ml-starter-media-"));
    try {
      for (const token of ["a", "b"]) {
        const r = await apiRequest(
          f,
          "POST",
          "/api/v1/starter-packs/english-everyday/install",
          { token, body: { version: pack.version, sha256: packDigest(pack) } },
        );
        assert.equal(r.status, 200, r.data.toString());
        assert.equal(r.json().added, 8);
      }
      const assets = (
        await f.admin.query(
          "SELECT * FROM product.media_assets WHERE user_id=$1",
          [f.a.context.userId],
        )
      ).rows;
      assert.equal(assets.length, 11);
      assert.ok(
        assets.every(
          (a) =>
            a.storage_key.startsWith(`private/${f.a.context.userId}/`) &&
            a.provenance.source === "starter-pack",
        ),
      );
      assert.equal(
        (
          await apiRequest(f, "GET", `/api/v1/media/${assets[0].id}`, {
            token: "b",
          })
        ).status,
        404,
      );
      const cards = (
        await f.admin.query(
          "SELECT c.id,c.template_ord FROM product.cards c JOIN product.notes n ON n.id=c.note_id WHERE c.user_id=$1 AND n.word='puddle'",
          [f.a.context.userId],
        )
      ).rows;
      for (const card of cards) {
        const r = await apiRequest(
          f,
          "GET",
          `/api/v1/cards/${card.id}/presentation`,
        );
        assert.equal(r.status, 200);
        assert.ok(r.json().back.blocks.some((b) => b.role === "pronunciation"));
        assert.ok(r.json().back.blocks.some((b) => b.role === "image"));
        assert.equal(
          r.json().front.blocks.some((b) => b.role === "pronunciation"),
          card.template_ord === 1,
        );
      }
      const replay = await apiRequest(
        f,
        "POST",
        "/api/v1/starter-packs/english-everyday/install",
        { body: { version: pack.version, sha256: packDigest(pack) } },
      );
      assert.equal(replay.json().added, 0);
      assert.equal(
        (
          await f.admin.query(
            "SELECT * FROM product.media_assets WHERE user_id=$1",
            [f.a.context.userId],
          )
        ).rowCount,
        11,
      );
    } finally {
      await f.close();
      await rm(f.mediaRoot, { recursive: true, force: true });
    }
  },
);
