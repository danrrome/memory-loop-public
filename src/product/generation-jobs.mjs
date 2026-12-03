import { normalizeSubtitleContext } from "../subtitle-context.mjs";
import { requireAiConsent } from "./privacy/consent.mjs";
import { randomUUID } from "node:crypto";
import { objectOnly, resourceId, version, uuidId } from "./http.mjs";
import { ownNote } from "./notes.mjs";
import { ownDeck } from "./decks.mjs";
import { ownAsset } from "./media.mjs";
import { ProductApiError } from "./errors.mjs";
import { jobDto } from "./jobs.mjs";
import {
  checkGenerationBudget,
  reserveGeneration,
} from "./generation-budget.mjs";
export async function createGenerationJob(c, owner, { body, key }) {
  const kind = body?.kind;
  if (!["dictionary", "audio", "image"].includes(kind))
    throw new ProductApiError("INVALID_REQUEST");
  let deckId,
    noteId = null,
    payload;
  if (kind === "dictionary") {
    objectOnly(
      body,
      ["kind", "deck_id", "word", "sentence", "source", "mode", "asset_id", "subtitle_context"],
      ["kind", "deck_id", "word", "mode"],
    );
    resourceId(body.deck_id);
    if (
      typeof body.word !== "string" ||
      !body.word.trim() ||
      body.word.length > 200 ||
      !["dictionary", "ai"].includes(body.mode) ||
      ["sentence", "source"].some(
        (k) =>
          body[k] !== undefined &&
          (typeof body[k] !== "string" || body[k].length > 5000),
      )
    )
      throw new ProductApiError("INVALID_REQUEST");
    await ownDeck(c, owner, body.deck_id);
    // A screenshot is private account data. Resolve ownership before placing
    // its identifier in a durable job, rather than trusting a client URL.
    let screenshotMime;
    if (body.asset_id !== undefined) {
      const asset = await ownAsset(c, owner, body.asset_id);
      screenshotMime=asset.mime_type;
      if (body.mode !== "ai" || !/^image\/(png|jpeg|webp)$/.test(asset.mime_type))
        throw new ProductApiError("INVALID_REQUEST");
    }
    let subtitleContext;
    try { subtitleContext=normalizeSubtitleContext(body.subtitle_context); }
    catch { throw new ProductApiError('INVALID_REQUEST'); }
    deckId = body.deck_id;
    payload = {
      word: body.word.trim(),
      sentence: body.sentence || "",
      source: body.source || "",
      mode: body.mode,
      ...(subtitleContext ? {subtitleContext} : {}),
      ...(body.asset_id ? {asset_id:body.asset_id,asset_mime:screenshotMime} : {}),
    };
  } else {
    objectOnly(
      body,
      ["kind", "note_id", "expected_version", "style", "replace"],
      ["kind", "note_id", "expected_version"],
    );
    resourceId(body.note_id);
    version(body.expected_version);
    if (body.style !== undefined && (kind !== "image" || typeof body.style !== "string" || body.style.length > 4000))
      throw new ProductApiError("INVALID_REQUEST");
    if (body.replace !== undefined && (kind !== "image" || typeof body.replace !== "boolean"))
      throw new ProductApiError("INVALID_REQUEST");
    const note = await ownNote(c, owner, body.note_id, true);
    if (note.version !== body.expected_version)
      throw new ProductApiError("STALE_VERSION");
    // Unfinished notes are advanced only by their coordinator. A manual media
    // job must not bypass the text/voice prerequisites or block its later stage.
    if(note.inactive_reason)throw new ProductApiError('CONFLICT');
    const deck = await ownDeck(c, owner, note.deck_id);
    if (kind === "image" && /(?:^|::)movies(?:$|::)/i.test(deck.path))
      throw new ProductApiError("CONFLICT");
    if (
      note.note_type !== "english_context" ||
      (!body.replace && note[kind]) ||
      (!body.replace && (
        await c.query(
          "SELECT 1 FROM product.note_media WHERE user_id=$1 AND note_id=$2 AND role=$3",
          [owner.userId, note.id, kind],
        )
      ).rowCount)
    )
      throw new ProductApiError("CONFLICT");
    deckId = note.deck_id;
    noteId = note.id;
    payload = { expected_version: note.version, ...(kind === "image" ? {style:(body.style || "").trim(), replace:body.replace === true} : {}) };
  }
  if (kind !== "dictionary" || payload.mode === "ai")
    await requireAiConsent(c, owner);
  await checkGenerationBudget(c, owner, kind);
  const {
    rows: [job],
  } = await c.query(
    "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,deck_id,note_id,payload,max_attempts) VALUES($1,$2,$3,$4,$5,$6,$7,1) RETURNING *",
    [randomUUID(), owner.userId, kind, uuidId(key), deckId, noteId, payload],
  );
  await reserveGeneration(c, owner, job);
  return jobDto(job);
}
