import { randomUUID } from "node:crypto";
import { objectOnly, resourceId, uuidId } from "./http.mjs";
import { ownDeck } from "./decks.mjs";
import { ownAsset } from "./media.mjs";
import { ProductApiError } from "./errors.mjs";
export function jobDto(job) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status === "completed" ? "succeeded" : job.status,
    progress: (job.progress || 0) / 100,
    result_id: null,
    error_code: job.error_code || null,
    created_at: new Date(job.created_at).toISOString(),
    attempts: job.attempts || 0,
    deck_id: job.deck_id ? String(job.deck_id) : null,
    note_id: job.note_id ? String(job.note_id) : null,
    result: job.status === "completed" ? job.result || {} : null,
    cancel_requested: Boolean(job.cancel_requested_at),
  };
}
export async function listJobs(client, context, { query }) {
  const cursor = query.get("cursor");
  const anchor = cursor ? await ownJob(client, context, cursor) : null;
  const { rows } = await client.query(
    `SELECT * FROM product.jobs WHERE user_id=$1
     AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid))
     ORDER BY created_at DESC,id DESC LIMIT 31`,
    [context.userId, anchor?.created_at || null, anchor?.id || null],
  );
  return {
    items: rows.slice(0, 30).map((j) => ({ ...jobDto(j), result: null })),
    next_cursor: rows.length > 30 ? rows[29].id : null,
  };
}
export async function createImportJob(client, context, { body, key }) {
  objectOnly(body, ["deck_id", "asset_id"], ["deck_id", "asset_id"]);
  resourceId(body.deck_id);
  uuidId(body.asset_id);
  await ownDeck(client, context, body.deck_id, true);
  const asset = await ownAsset(client, context, body.asset_id, true);
  if (asset.mime_type !== "application/zip")
    throw new ProductApiError("INVALID_REQUEST");
  const {
    rows: [job],
  } = await client.query(
    "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,deck_id,payload) VALUES($1,$2,'import',$3,$4,$5) RETURNING *",
    [
      randomUUID(),
      context.userId,
      uuidId(key),
      body.deck_id,
      { asset_id: asset.id, format: "anki" },
    ],
  );
  return jobDto(job);
}
export async function ownJob(client, context, id, lock = false) {
  uuidId(id);
  const {
    rows: [job],
  } = await client.query(
    `SELECT * FROM product.jobs WHERE user_id=$1 AND id=$2 ${lock ? "FOR UPDATE" : ""}`,
    [context.userId, id],
  );
  if (!job) throw new ProductApiError("NOT_FOUND");
  return job;
}
export async function getJob(client, context, { params }) {
  return jobDto(await ownJob(client, context, params[0]));
}
export async function cancelJob(client, context, { params }) {
  const job = await ownJob(client, context, params[0], true);
  if (["failed", "completed"].includes(job.status))
    throw new ProductApiError("CONFLICT");
  const {
    rows: [updated],
  } = await client.query(
    "UPDATE product.jobs SET status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,cancel_requested_at=COALESCE(cancel_requested_at,now()),updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING *",
    [context.userId, job.id],
  );
  return jobDto(updated);
}
