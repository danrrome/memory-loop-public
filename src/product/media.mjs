import {
  createHmac,
  randomBytes,
  timingSafeEqual,
  createHash,
  randomUUID,
} from "node:crypto";
import { open, lstat, mkdir, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, isAbsolute, join } from "node:path";
import { uuidId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
import { validateMediaBytes } from "./media-limits.mjs";
const signingKey =
  process.env.PRODUCT_MEDIA_TOKEN_SECRET || randomBytes(32).toString("hex");
if (signingKey.length < 32)
  throw Error("Media token secret must contain at least 32 characters.");
const sign = (text) =>
  createHmac("sha256", signingKey).update(text).digest("base64url");
export async function ownAsset(client, context, id, lock = false) {
  uuidId(id);
  const {
    rows: [asset],
  } = await client.query(
    `SELECT * FROM product.media_assets WHERE user_id=$1 AND id=$2 ${lock ? "FOR KEY SHARE" : ""}`,
    [context.userId, id],
  );
  if (!asset) throw new ProductApiError("NOT_FOUND");
  return asset;
}
export async function mediaDownload(
  client,
  context,
  { params, now, publicApiUrl },
) {
  const asset = await ownAsset(client, context, params[0]);
  let base;
  try {
    base = new URL(publicApiUrl);
    if (
      (base.protocol !== "https:" &&
        !(
          base.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
        )) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      base.pathname !== "/api/v1"
    )
      throw Error();
  } catch {
    throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  }
  const expires = now.getTime() + 60000,
    payload = Buffer.from(
      JSON.stringify({
        asset: asset.id,
        user: context.userId,
        session: context.sessionId,
        expires,
      }),
    ).toString("base64url");
  return {
    url: `${base}/media/${asset.id}/content?ticket=${payload}.${sign(payload)}`,
    expires_at: new Date(expires).toISOString(),
  };
}
export async function getMediaMetadata(client, context, { params }) {
  const a = await ownAsset(client, context, params[0]);
  return {
    id: a.id,
    mime_type: a.mime_type,
    byte_size: Number(a.byte_size),
    sha256: a.sha256,
    provenance: a.provenance,
  };
}
function verifyTicket(ticket, context, id, now) {
  try {
    if (typeof ticket !== "string" || ticket.length > 2048) throw Error();
    const [payload, signature, ...rest] = ticket.split("."),
      expected = sign(payload);
    if (
      rest.length ||
      !signature ||
      signature.length !== expected.length ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
    )
      throw Error();
    const item = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (
      item.asset !== id ||
      item.user !== context.userId ||
      item.session !== context.sessionId ||
      !Number.isFinite(item.expires) ||
      item.expires <= now.getTime() ||
      item.expires > now.getTime() + 60000
    )
      throw Error();
  } catch {
    throw new ProductApiError("NOT_FOUND");
  }
}
export async function privateAssetBytes(root, context, asset) {
  if (!root || !isAbsolute(root))
    throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  const key = asset.storage_key,
    prefix = `private/${context.userId}/`;
  if (
    typeof key !== "string" ||
    !key.startsWith(prefix) ||
    key.length > 1024 ||
    key.includes("\\") ||
    key
      .split("/")
      .some((s) => !s || s === "." || s === ".." || s.includes("\0"))
  )
    throw new ProductApiError("NOT_FOUND");
  const parts = key.split("/");
  let directory = resolve(root),
    file;
  try {
    for (const part of [null, ...parts.slice(0, -1)]) {
      if (part) directory = join(directory, part);
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error();
    }
    file = await open(
      join(directory, parts.at(-1)),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.size !== Number(asset.byte_size) ||
      stat.size > 64 * 1024 * 1024
    )
      throw Error();
    const data = await file.readFile();
    if (createHash("sha256").update(data).digest("hex") !== asset.sha256)
      throw Error();
    return data;
  } catch (error) {
    if (error instanceof ProductApiError) throw error;
    throw new ProductApiError("NOT_FOUND");
  } finally {
    await file?.close();
  }
}
export async function mediaContent(
  client,
  context,
  { params, query, now, mediaRoot },
) {
  const asset = await ownAsset(client, context, params[0]);
  verifyTicket(query.get("ticket"), context, asset.id, now);
  const data = await privateAssetBytes(mediaRoot, context, asset);
  const mime =
    /^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|flac)|font\/ttf)$/.test(
      asset.mime_type,
    )
      ? asset.mime_type
      : "application/octet-stream";
  return { data, mime };
}
export function uploadDigest({ bytes, mime }) {
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    byte_size: bytes.length,
    mime_type: mime,
  };
}
export async function uploadMedia(
  client,
  context,
  { upload, mediaRoot, effects },
) {
  if (context.clientKind === "extension" && !upload.mime.startsWith("image/"))
    throw new ProductApiError("FORBIDDEN");
  validateMediaBytes(upload.bytes, upload.mime);
  return storePrivateAsset(client, context, {
    bytes: upload.bytes,
    mime: upload.mime,
    mediaRoot,
    effects,
    provenance: { source: "upload", rights: "user_provided_private" },
  });
}
export async function storePrivateAsset(
  client,
  context,
  { bytes, mime, mediaRoot, effects, provenance, legacyPath = null },
) {
  validateMediaBytes(bytes, mime);
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('private-storage'),hashtext($1))",
    [context.userId],
  );
  const {
    rows: [usage],
  } = await client.query(
    "SELECT COALESCE(sum(byte_size),0)::text AS bytes FROM product.media_assets WHERE user_id=$1",
    [context.userId],
  );
  if (BigInt(usage.bytes) + BigInt(bytes.length) > 2n * 1024n * 1024n * 1024n)
    throw new ProductApiError("RATE_LIMITED");
  if (!mediaRoot || !isAbsolute(mediaRoot))
    throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  const id = randomUUID(),
    key = `private/${context.userId}/${id}`,
    root = resolve(mediaRoot);
  let directory = root;
  for (const part of [null, "private", context.userId]) {
    if (part) {
      directory = join(directory, part);
      await mkdir(directory, { recursive: true, mode: 0o700 });
    }
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  }
  const path = join(root, key),
    file = await open(
      path,
      constants.O_CREAT |
        constants.O_EXCL |
        constants.O_WRONLY |
        constants.O_NOFOLLOW,
      0o600,
    );
  effects.push(() => unlink(path));
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally {
    await file.close();
  }
  const info = uploadDigest({ bytes, mime });
  await client.query(
    "INSERT INTO product.media_assets(id,user_id,storage_key,byte_size,sha256,mime_type,provenance,legacy_path) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    [
      id,
      context.userId,
      key,
      info.byte_size,
      info.sha256,
      info.mime_type,
      provenance || { source: "unknown", rights: "unknown_private" },
      legacyPath,
    ],
  );
  return { id, mime_type: info.mime_type, byte_size: info.byte_size };
}
