import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { storePrivateAsset } from "../media.mjs";
import { ProductApiError } from "../errors.mjs";
// This root is bundled application content, never a personal import/media directory.
const root = new URL("../../../content/starter-packs/", import.meta.url);
export async function starterMediaBytes(pack, asset) {
  if (
    !/^[a-z][a-z0-9-]{2,63}$/.test(pack.id) ||
    !/^[-a-z0-9]+\.(png|wav)$/.test(asset.file) ||
    asset.rights?.status !== "approved"
  )
    throw new ProductApiError("INVALID_REQUEST");
  const bytes = await readFile(new URL(`${pack.id}/media/${asset.file}`, root));
  if (
    bytes.length > 2 * 1024 * 1024 ||
    createHash("sha256").update(bytes).digest("hex") !== asset.sha256
  )
    throw new ProductApiError("CONFLICT");
  return bytes;
}
export async function copyStarterMedia(
  c,
  u,
  pack,
  item,
  { mediaRoot, effects },
) {
  const fields = {},
    media = [];
  for (const asset of item.media || []) {
    const stored = await storePrivateAsset(c, u, {
      bytes: await starterMediaBytes(pack, asset),
      mime: asset.mime,
      mediaRoot,
      effects,
      provenance: {
        source: "starter-pack",
        pack_id: pack.id,
        pack_version: pack.version,
        item_id: item.id,
        ...asset.rights,
        sha256: asset.sha256,
      },
    });
    media.push({ id: stored.id, kind: asset.kind, field: asset.kind });
    fields[asset.kind] =
      asset.kind === "audio" ? `[sound:${stored.id}]` : stored.id;
  }
  return { fields, media };
}
