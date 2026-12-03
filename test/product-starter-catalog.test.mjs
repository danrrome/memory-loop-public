import test from "node:test";
import assert from "node:assert/strict";
import {
  listStarterPacks,
  allowedPack,
  validatePack,
  packDigest,
} from "../src/product/starter/catalog.mjs";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { samplePack } from "./helpers/product-starter-pack.mjs";

test("starter catalog validates immutable release shape and excludes personal import discovery", () => {
  const p = samplePack();
  assert.equal(validatePack(p), p);
  assert.equal(packDigest(p), packDigest(structuredClone(p)));
  for (const bad of [
    { ...p, version: "latest" },
    { ...p, rights: { status: "unknown" } },
    { ...p, items: [...p.items, ...p.items] },
    { ...p, items: [] },
  ])
    assert.throws(() => validatePack(bad));
  assert.throws(() => allowedPack("kaishi", "1.0.0"));
  assert.throws(() => allowedPack("../private", "1.0.0"));
  assert.equal(listStarterPacks().format_version, 1);
});
test(
  "starter catalog requires a session and rejects owner parameters",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/starter-packs", { token: null }))
          .status,
        401,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/starter-packs")).status,
        200,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/starter-packs?user_id=other"))
          .status,
        400,
      );
    } finally {
      await f.close();
    }
  },
);
