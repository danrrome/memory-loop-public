import { objectOnly, resourceId, uuidId, version } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
import { bodyDigest } from "./mutations.mjs";
import {
  readSchedulingSettings,
  schedulingSnapshot,
} from "./scheduling-settings.mjs";
import { ownCard } from "./cards.mjs";
import { ownNote } from "./notes.mjs";
import { availableCards } from "./study.mjs";
import { applyProductRating, productRatings } from "./study-scheduler.mjs";
import { fsrsCardToRow } from "../scheduler.mjs";
import { productTyping, normalizeTypedAnswer } from "./typing.mjs";
export async function submitReview(
  client,
  context,
  { body, clock = () => new Date() },
) {
  objectOnly(
    body,
    [
      "review_id",
      "card_id",
      "expected_version",
      "expected_note_version",
      "rating",
      "typing",
    ],
    [
      "review_id",
      "card_id",
      "expected_version",
      "expected_note_version",
      "rating",
    ],
  );
  uuidId(body.review_id);
  resourceId(body.card_id);
  version(body.expected_version);
  version(body.expected_note_version);
  if (!productRatings.includes(body.rating))
    throw new ProductApiError("INVALID_REQUEST");
  if (body.typing !== undefined) {
    objectOnly(body.typing, ["answer","give_up"], ["answer","give_up"]);
    if (typeof body.typing.answer !== 'string' || body.typing.answer.length > 512 || typeof body.typing.give_up !== 'boolean' || body.rating !== (body.typing.give_up ? 1 : 4))
      throw new ProductApiError("INVALID_REQUEST");
  }
  const digest = bodyDigest(body);
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('reviews'),hashtext($1))",
    [context.userId],
  );
  const {
    rows: [receipt],
  } = await client.query(
    "SELECT body_sha256,response_body FROM product.review_receipts WHERE user_id=$1 AND review_id=$2",
    [context.userId, body.review_id],
  );
  if (receipt) {
    if (receipt.body_sha256 !== digest)
      throw new ProductApiError("IDEMPOTENCY_CONFLICT");
    return { ...receipt.response_body, replayed: true };
  }
  const now = clock(); // Actual acceptance time after waiting for the account's review lock.
  const initial = await ownCard(client, context, body.card_id);
  const note = await ownNote(client, context, String(initial.note_id), true);
  const card = await ownCard(client, context, body.card_id, true);
  if (
    card.version !== body.expected_version ||
    note.version !== body.expected_note_version
  )
    throw new ProductApiError("STALE_VERSION");
  if (card.template_ord === 3) {
    if (!body.typing) throw new ProductApiError("INVALID_REQUEST");
    if (!body.typing.give_up && normalizeTypedAnswer(body.typing.answer) !== normalizeTypedAnswer(productTyping(note).answer))
      throw new ProductApiError("WRONG_ANSWER");
  } else if (body.typing !== undefined) throw new ProductApiError("INVALID_REQUEST");
  const config = await readSchedulingSettings(client, context);
  const eligible = await availableCards(client, context, {
    now,
    timeZone: config.time_zone,
    cardId: body.card_id,
  });
  if (!eligible.some((c) => String(c.id) === body.card_id))
    throw new ProductApiError("CONFLICT");
  const next = fsrsCardToRow(
      applyProductRating(card, body.rating, now, config).card,
    ),
    keys = Object.keys(next);
  const {
    rows: [updated],
  } = await client.query(
    `UPDATE product.cards SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(",")},version=version+1 WHERE user_id=$1 AND id=$2 RETURNING version`,
    [context.userId, card.id, ...keys.map((k) => next[k])],
  );
  const {
    rows: [log],
  } = await client.query(
    `INSERT INTO product.review_log(user_id,card_id,rating,reviewed_at,due_before,due_after,state_before,state_after,scheduled_days,stability,difficulty,scheduler_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [
      context.userId,
      card.id,
      body.rating,
      now.toISOString(),
      card.due,
      next.due,
      card.state,
      next.state,
      next.scheduled_days,
      next.stability,
      next.difficulty,
      schedulingSnapshot(config),
    ],
  );
  await client.query(
    `INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,scheduled_days_before,last_review_before,capture_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'live')`,
    [
      context.userId,
      log.id,
      card.id,
      note.id,
      card.template_ord,
      now.toISOString(),
      body.rating,
      card.state,
      card.scheduled_days,
      card.last_review,
    ],
  );
  const result = {
    review_id: body.review_id,
    card_id: String(card.id),
    card_version: updated.version,
    answered_at: now.toISOString(),
    due: next.due,
    rating: body.rating,
    replayed: false,
  };
  await client.query(
    "INSERT INTO product.review_receipts(user_id,review_id,card_id,body_sha256,response_body) VALUES($1,$2,$3,$4,$5)",
    [context.userId, body.review_id, card.id, digest, result],
  );
  return result;
}
export async function getReviewReceipt(client, context, { params }) {
  const id = uuidId(params[0]);
  const {
    rows: [row],
  } = await client.query(
    "SELECT response_body FROM product.review_receipts WHERE user_id=$1 AND review_id=$2",
    [context.userId, id],
  );
  if (!row) throw new ProductApiError("NOT_FOUND");
  return { ...row.response_body, replayed: true };
}
