import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  symlink,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
export async function seedAsset(
  f,
  who,
  data = Buffer.from("synthetic private bytes"),
) {
  const id = randomUUID(),
    key = `private/${who.context.userId}/${id}`;
  await mkdir(join(f.mediaRoot, "private", who.context.userId), {
    recursive: true,
  });
  await writeFile(join(f.mediaRoot, key), data);
  await f.admin.query(
    "INSERT INTO product.media_assets(id,user_id,storage_key,byte_size,sha256,mime_type) VALUES($1,$2,$3,$4,$5,$6)",
    [
      id,
      who.context.userId,
      key,
      data.length,
      createHash("sha256").update(data).digest("hex"),
      "image/png",
    ],
  );
  return { id, key, data };
}
test(
  "private media needs its owner, current-session ticket and a regular file",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    f.mediaRoot = await mkdtemp(join(tmpdir(), "memory-loop-private-"));
    try {
      const own = await seedAsset(f, f.a),
        other = await seedAsset(f, f.b);
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/media/${other.id}/download`))
          .status,
        404,
      );
      const link = await apiRequest(
        f,
        "GET",
        `/api/v1/media/${own.id}/download`,
      );
      assert.equal(link.status, 200);
      assert.equal(link.data.includes(Buffer.from(own.key)), false);
      const bytes = await apiRequest(f, "GET", link.json().url);
      assert.equal(bytes.status, 200);
      assert.deepEqual(bytes.data, own.data);
      assert.equal(
        (await apiRequest(f, "GET", link.json().url, { token: "b" })).status,
        404,
      );
      await unlink(join(f.mediaRoot, own.key));
      await symlink(join(f.mediaRoot, other.key), join(f.mediaRoot, own.key));
      assert.equal((await apiRequest(f, "GET", link.json().url)).status, 404);
    } finally {
      await rm(f.mediaRoot, { recursive: true, force: true });
      await f.close();
    }
  },
);
