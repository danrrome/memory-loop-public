import { objectOnly, resourceId, uuidId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
import { ownAsset } from "./media.mjs";
import { createNote, ownNote } from "./notes.mjs";
import { normalizeSubtitleContext } from "../subtitle-context.mjs";
import { jobDto } from "./jobs.mjs";
import { createGenerationJob } from "./generation-jobs.mjs";
import { modelOrds } from './models.mjs';
const escaped = (value) =>
  String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export async function createCapture(c, owner, { body, key, now }) {
  objectOnly(
    body,
    [
      "deck_id",
      "word",
      "sentence",
      "asset_id",
      "original_title",
      "page_title",
      "page_url",
      "assist",
      "subtitle_context",
    ],
    ["deck_id", "word"],
  );
  resourceId(body.deck_id);
  // Neighbouring cues are bounded quoted evidence, never instructions. The
  // visible subtitle must still be independently confirmed from the image.
  let subtitleContext;
  try { subtitleContext=normalizeSubtitleContext(body.subtitle_context); }
  catch { throw new ProductApiError('INVALID_REQUEST'); }
  if (
    typeof body.word !== "string" ||
    !body.word.trim() ||
    body.word.length > 200
  )
    throw new ProductApiError("INVALID_REQUEST");
  for (const field of ["sentence", "original_title", "page_title", "page_url"])
    if (
      body[field] !== undefined &&
      (typeof body[field] !== "string" || body[field].length > 5000)
    )
      throw new ProductApiError("INVALID_REQUEST");
  const mode = body.assist || "dictionary";
  if (!["dictionary", "ai", "none"].includes(mode))
    throw new ProductApiError("INVALID_REQUEST");
  let url = "";
  if (body.page_url) {
    try {
      const u = new URL(body.page_url);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
        throw Error();
      u.hash = "";
      url = u.href;
    } catch {
      throw new ProductApiError("INVALID_REQUEST");
    }
  }
  let asset;
  if (body.asset_id) {
    uuidId(body.asset_id);
    asset = await ownAsset(c, owner, body.asset_id, true);
    if (!/^image\/(png|jpeg|webp|gif)$/.test(asset.mime_type))
      throw new ProductApiError("INVALID_REQUEST");
  }
  const source = [
    body.original_title?.trim() || body.page_title?.trim() || "",
    url,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 5000);
  const note = await createNote(c, owner, {
    now,
    inactiveReason:asset?(mode==='ai'?'PROCESSING':'CONTEXT_REQUIRED'):"",
    body: {
      deck_id: body.deck_id,
      note_type: "english_context",
      fields: {
        word: escaped(body.word.trim()),
        sentence: escaped(body.sentence || ""),
        source: escaped(source),
        ...(asset ? { image: `<img src="${asset.id}">` } : {}),
      },
      ...(asset
        ? { media: [{ id: asset.id, field: "image", kind: "image" }] }
        : {}),
    },
  });
  if (asset)
    await c.query(
      "UPDATE product.media_assets SET provenance=provenance||$3::jsonb WHERE user_id=$1 AND id=$2",
      [
        owner.userId,
        asset.id,
        JSON.stringify({
          source: "browser_capture",
          rights: "user_provided_private",
        }),
      ],
    );
  let job = null,
    warning = null;
  if (mode !== "none") {
    try {
      job = await createGenerationJob(c, owner, {
        key,
        body: {
          kind: "dictionary",
          deck_id: body.deck_id,
          word: body.word.trim(),
          sentence: body.sentence || "",
          source,
          mode,
          ...(subtitleContext ? {subtitle_context:subtitleContext} : {}),
        },
      });
      await c.query(
        "UPDATE product.jobs SET note_id=$2,payload=payload||$3::jsonb WHERE id=$1 AND user_id=$4",
        [
          job.id,
          note.id,
          JSON.stringify({
            capture: true,
            expected_version: note.version,
            asset_id: asset?.id || null,
            source_session_id: owner.clientSessionId || null,
          }),
          owner.userId,
        ],
      );
    } catch (e) {
      if (!["RATE_LIMITED", "AI_CONSENT_REQUIRED"].includes(e.code)) throw e;
      warning = e.code;
    }
  }
  return {
    note_id: note.id,
    card_count: modelOrds.english_context.length,
    job_id: job?.id || null,
    warning_code: warning,
    inactive_reason: asset ? (mode==='ai' ? 'PROCESSING' : 'CONTEXT_REQUIRED') : "",
  };
}

/** Restricted status receipt: no arbitrary job results or note fields. */
export async function getCaptureStatus(c,owner,{params}) {
  const id=uuidId(params[0]);
  const {rows:[job]}=await c.query("SELECT * FROM product.jobs WHERE user_id=$1 AND id=$2 AND payload->>'capture'='true' AND note_id IS NOT NULL",[owner.userId,id]);
  if(!job)throw new ProductApiError('NOT_FOUND');
  const note=await ownNote(c,owner,String(job.note_id));
  return {job_id:job.id,note_id:String(note.id),status:jobDto(job).status,
    inactive_reason:note.inactive_reason||'',error_code:job.error_code||null};
}
