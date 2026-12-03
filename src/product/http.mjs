import { ProductApiError } from "./errors.mjs";
import { mediaLimits } from "./media-limits.mjs";
export function rejectBody(request) {
  if (
    Number(request.headers["content-length"] || 0) > 0 ||
    request.headers["transfer-encoding"]
  )
    throw new ProductApiError("INVALID_REQUEST");
}
export function queryOnly(query, allowed) {
  for (const key of query.keys())
    if (!allowed.includes(key) || query.getAll(key).length !== 1)
      throw new ProductApiError("INVALID_REQUEST");
}
export function objectOnly(value, allowed, required = []) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k)) ||
    required.some((k) => !Object.hasOwn(value, k))
  )
    throw new ProductApiError("INVALID_REQUEST");
  return value;
}
export function resourceId(value) {
  if (
    typeof value !== "string" ||
    !/^[1-9]\d{0,18}$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  )
    throw new ProductApiError("INVALID_REQUEST");
  return value;
}
export function uuidId(value) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new ProductApiError("INVALID_REQUEST");
  return value.toLowerCase();
}
export function version(value) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new ProductApiError("INVALID_REQUEST");
  return value;
}
export function queryVersion(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value))
    throw new ProductApiError("INVALID_REQUEST");
  return version(Number(value));
}
export async function readProductJson(request) {
  if (
    !/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")
  )
    throw new ProductApiError("INVALID_REQUEST");
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    const b = Buffer.from(chunk);
    size += b.length;
    if (size > 1048576) throw new ProductApiError("PAYLOAD_TOO_LARGE");
    chunks.push(b);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ProductApiError("INVALID_REQUEST");
  }
}
export async function readUpload(request) {
  const mime = String(request.headers["content-type"] || "").toLowerCase();
  if (!Object.hasOwn(mediaLimits, mime))
    throw new ProductApiError("INVALID_REQUEST");
  if (Number(request.headers["content-length"]) > mediaLimits[mime])
    throw new ProductApiError("PAYLOAD_TOO_LARGE");
  let size = 0;
  const chunks = [];
  for await (const part of request) {
    const chunk = Buffer.from(part);
    size += chunk.length;
    if (size > mediaLimits[mime])
      throw new ProductApiError("PAYLOAD_TOO_LARGE");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length) throw new ProductApiError("INVALID_REQUEST");
  return { bytes, mime };
}
