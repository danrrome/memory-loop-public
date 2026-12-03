import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { bodyDigest } from "./mutations.mjs";
import { resourceId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
const key =
  process.env.PRODUCT_CURSOR_SECRET || randomBytes(32).toString("hex");
if (key.length < 32)
  throw new Error("Cursor secret must contain at least 32 characters.");
const sign = (text) =>
  createHmac("sha256", key).update(text).digest("base64url");
export function pageOptions(query, context, filter) {
  const raw = query.get("limit") ?? "50";
  if (!/^(?:[1-9]|[1-9]\d|100)$/.test(raw))
    throw new ProductApiError("INVALID_REQUEST");
  const scope = bodyDigest({ userId: context.userId, filter });
  let after = "0";
  const cursor = query.get("cursor");
  if (cursor) {
    try {
      if (cursor.length > 2048) throw Error();
      const [payload, signature, ...rest] = cursor.split(".");
      const expected = sign(payload);
      if (
        rest.length ||
        !signature ||
        signature.length !== expected.length ||
        !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
      )
        throw Error();
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString());
      if (parsed.scope !== scope) throw Error();
      after = resourceId(parsed.after);
    } catch {
      throw new ProductApiError("INVALID_REQUEST");
    }
  }
  return { limit: Number(raw), after, scope };
}
export function pageResult(rows, page, map) {
  const more = rows.length > page.limit;
  const selected = rows.slice(0, page.limit);
  let next = null;
  if (more) {
    const payload = Buffer.from(
      JSON.stringify({ scope: page.scope, after: String(selected.at(-1).id) }),
    ).toString("base64url");
    next = `${payload}.${sign(payload)}`;
  }
  return { items: selected.map(map), next_cursor: next };
}
