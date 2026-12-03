import { createHash } from "node:crypto";
import { uuidId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
export function bodyDigest(value) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
export async function runIdempotent(
  client,
  context,
  { key, operation, payload },
  action,
) {
  key = uuidId(key);
  const digest = bodyDigest(payload);
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",
    [context.userId, `${operation}:${key}`],
  );
  const {
    rows: [receipt],
  } = await client.query(
    "SELECT body_sha256,response_status,response_body FROM product.mutation_receipts WHERE user_id=$1 AND operation=$2 AND idempotency_key=$3",
    [context.userId, operation, key],
  );
  if (receipt) {
    if (receipt.body_sha256 !== digest)
      throw new ProductApiError("IDEMPOTENCY_CONFLICT");
    return { status: receipt.response_status, body: receipt.response_body };
  }
  const result = await action();
  await client.query(
    "INSERT INTO product.mutation_receipts(user_id,operation,idempotency_key,body_sha256,response_status,response_body) VALUES($1,$2,$3,$4,$5,$6)",
    [
      context.userId,
      operation,
      key,
      digest,
      result.status,
      result.body ?? null,
    ],
  );
  return result;
}
