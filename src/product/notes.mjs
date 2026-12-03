import {ownBatch,enqueueBatchStage} from "./note-batches.mjs";
import {createGenerationJob} from "./generation-jobs.mjs";
import {ownAsset} from "./media.mjs";
import { pageOptions, pageResult } from "./pagination.mjs";
import { resourceId, objectOnly, version, queryVersion, uuidId } from "./http.mjs";
import { assertReviewedVocabulary } from '../vocabulary-quality.mjs';
import { ProductApiError } from "./errors.mjs";
import { noteSearchSql } from "./note-search.mjs";
import { plainRich } from "./rich-content.mjs";
import { scopeDeckIds, ownDeck } from "./decks.mjs";
import {
  textFields,
  validateFields,
  canonicalFields,
  ensureTemplates,
  modelOrds,
  attachMedia,
} from "./models.mjs";
export function noteDto(row, media = []) {
  let fields = Object.fromEntries(
    textFields.map((key) => [key, row[key] || ""]),
  );
  if (row.note_type === "english_context") {
    try {
      const custom = JSON.parse(row.fields_json || "{}");
      fields.HintEN = typeof custom.HintEN === "string" ? custom.HintEN : "";
    } catch {
      fields.HintEN = "";
    }
  }
  if (row.note_type !== "english_context") {
    try {
      const custom = JSON.parse(row.fields_json);
      fields =
        row.note_type === "japanese_kiku" ? custom : { ...fields, ...custom };
    } catch {}
  }
  return {
    id: String(row.id),
    version: row.version,
    deck_id: String(row.deck_id),
    note_type: row.note_type,
    fields,
    media,
    inactive_reason:row.inactive_reason || "",
    ...(row.note_type === "english_context" ? {image_style: (()=>{try{return JSON.parse(row.fields_json || "{}").ImageStyle || "";}catch{return "";}})()} : {}),
  };
}
export async function collectionFilter(client, context, query) {
  const q = query.get("q") || "";
  if (q.length > 512) throw new ProductApiError("INVALID_REQUEST");
  const raw = query.get("deck_id"),
    children = query.get("include_children") || "false";
  if (!["true", "false"].includes(children))
    throw new ProductApiError("INVALID_REQUEST");
  const deckId = raw === null ? null : resourceId(raw);
  const ids = await scopeDeckIds(client, context, deckId, children === "true");
  return {
    q,
    deckId,
    children: children === "true",
    ids,
    like: `%${q.replace(/[\\%_]/g, "\\$&")}%`,
  };
}
export async function noteMedia(client, context, id) {
  const { rows } = await client.query(
    "SELECT a.id::text,m.role FROM product.note_media m JOIN product.media_assets a ON a.user_id=m.user_id AND a.id=m.asset_id WHERE m.user_id=$1 AND m.note_id=$2 ORDER BY a.id",
    [context.userId, id],
  );
  return rows.map((r) => ({ id: r.id, kind: r.role, field: r.role }));
}
export async function listNotes(client, context, { query }) {
  const filter = await collectionFilter(client, context, query),
    page = pageOptions(query, context, {
      kind: "notes",
      q: filter.q,
      deckId: filter.deckId,
      children: filter.children,
    });
  const { rows } = await client.query(
    `SELECT * FROM product.notes WHERE user_id=$1 AND id>$2
 AND($3::bigint[] IS NULL OR deck_id=ANY($3)) AND(${noteSearchSql()}) ORDER BY id LIMIT $5`,
    [context.userId, page.after, filter.ids, filter.like, page.limit + 1],
  );
  const media = new Map();
  const ids = rows.slice(0, page.limit).map((n) => String(n.id));
  for (const id of ids) media.set(id, []);
  if (ids.length) {
    // One owner-scoped lookup per page; a 100-note page must not perform
    // 100 separate network round trips to PostgreSQL for its media links.
    const assets = await client.query(
      `SELECT m.note_id::text,a.id::text,m.role
       FROM product.note_media m JOIN product.media_assets a
       ON a.user_id=m.user_id AND a.id=m.asset_id
       WHERE m.user_id=$1 AND m.note_id=ANY($2::bigint[])
       ORDER BY m.note_id,a.id`,
      [context.userId, ids],
    );
    for (const asset of assets.rows)
      media
        .get(asset.note_id)
        .push({ id: asset.id, kind: asset.role, field: asset.role });
  }
  return pageResult(rows, page, (row) =>
    noteDto(row, media.get(String(row.id))),
  );
}
export async function ownNote(client, context, id, lock = false) {
  id = resourceId(id);
  const {
    rows: [row],
  } = await client.query(
    `SELECT n.*,d.path AS presentation_deck_path FROM product.notes n
     JOIN product.decks d ON d.user_id=n.user_id AND d.id=n.deck_id
     WHERE n.user_id=$1 AND n.id=$2 ${lock ? "FOR UPDATE OF n" : ""}`,
    [context.userId, id],
  );
  if (!row) throw new ProductApiError("NOT_FOUND");
  return row;
}
export async function getNote(client, context, { params }) {
  const note = await ownNote(client, context, params[0]);
  const dto = noteDto(note, await noteMedia(client, context, note.id));
  return {
    ...dto,
    display_fields: Object.fromEntries(
      Object.entries(dto.fields)
        .filter(
          ([key]) =>
            ![
              "audio",
              "image",
              "audio_meta",
              "ExpressionAudio",
              "SentenceAudio",
              "Picture",
            ].includes(key),
        )
        .map(([key, value]) => [key, plainRich(value)]),
    ),
  };
}
export async function createNote(client, context, { body, now, inactiveReason = "" }) {
  objectOnly(
    body,
    ["deck_id", "note_type", "fields", "media", "suggestion_job_id"],
    ["deck_id", "note_type", "fields"],
  );
  resourceId(body.deck_id);
  validateFields(body.note_type, body.fields);
  let values = canonicalFields(body.note_type, body.fields), reviewedCustom = null;
  if (body.suggestion_job_id !== undefined) {
    uuidId(body.suggestion_job_id);
    const job = (await client.query("SELECT status,kind,result,payload FROM product.jobs WHERE user_id=$1 AND id=$2",[context.userId,body.suggestion_job_id])).rows[0];
    if (!job) throw new ProductApiError('NOT_FOUND');
    if (body.note_type !== 'english_context' || job.status !== 'completed' || job.kind !== 'dictionary' || !job.result?.reviewed_fields)
      throw new ProductApiError('INVALID_REQUEST');
    // Bind a reviewed screenshot analysis to the same attached private image.
    // Replacing a frame after review requires a new analysis, not a forged marker.
    if (job.payload?.asset_id && (body.fields.image !== `<img src="${job.payload.asset_id}">` ||
      !body.media?.some(item=>item.id === job.payload.asset_id && item.kind === "image")))
      throw new ProductApiError("INVALID_REQUEST");
    const checked = job.result.reviewed_fields;
    try { assertReviewedVocabulary(checked); } catch { throw new ProductApiError('INVALID_REQUEST'); }
    reviewedCustom = JSON.parse(checked.fields_json);
    for (const key of ['word','transcription','meaning_en','meaning_ru','sentence','extra','synonyms'])
      if (plainRich(values[key] || '') !== plainRich(checked[key] || '')) throw new ProductApiError('INVALID_REQUEST');
    if (plainRich(body.fields.HintEN || '') !== plainRich(reviewedCustom.HintEN || '')) throw new ProductApiError('INVALID_REQUEST');
    values = {...values,...checked};
  }
  if (!values.word.trim()) throw new ProductApiError("INVALID_REQUEST");
  await ownDeck(client, context, body.deck_id, true);
  await ensureTemplates(client, context, body.note_type);
  const columns = [
    "user_id",
    "deck_id",
    "note_type",
    ...textFields,
    "fields_json",
    "inactive_reason",
  ];
  const args = [
    context.userId,
    body.deck_id,
    body.note_type,
    ...textFields.map((k) => values[k]),
    body.note_type === "english_context"
      ? JSON.stringify(reviewedCustom || { HintEN: body.fields.HintEN || "" })
      : JSON.stringify(body.fields),
    inactiveReason,
  ];
  const {
    rows: [note],
  } = await client.query(
    `INSERT INTO product.notes(${columns.join(",")}) VALUES(${args.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
    args,
  );
  for (const ord of modelOrds[body.note_type])
    await client.query(
      "INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,$3,$4)",
      [context.userId, note.id, ord, now.toISOString()],
    );
  await attachMedia(client, context, note.id, body.media);
  return noteDto(note, await noteMedia(client, context, note.id));
}
export async function updateNote(client, context, { params, body }) {
  objectOnly(
    body,
    ["expected_version", "fields", "media", "deck_id"],
    ["expected_version"],
  );
  version(body.expected_version);
  if (Object.keys(body).length < 2)
    throw new ProductApiError("INVALID_REQUEST");
  const note = await ownNote(client, context, params[0], true);
  if (note.version !== body.expected_version)
    throw new ProductApiError("STALE_VERSION");
  const changes = {};
  let custom = note.fields_json;
  if (body.deck_id !== undefined) {
    resourceId(body.deck_id);
    await ownDeck(client, context, body.deck_id, true);
    changes.deck_id = body.deck_id;
  }
  if (body.fields !== undefined) {
    validateFields(note.note_type, body.fields);
    const merged = { ...noteDto(note).fields, ...body.fields };
    if (note.note_type === "japanese_kiku") {
      Object.assign(changes, canonicalFields(note.note_type, merged));
      delete changes.source;
      delete changes.synonyms;
      delete changes.audio_meta;
      custom = JSON.stringify(merged);
    } else {
      for (const key of textFields)
        if (Object.hasOwn(body.fields, key)) changes[key] = body.fields[key];
      if (
        note.note_type === "english_context" &&
        Object.hasOwn(body.fields, "HintEN")
      ) {
        let existing;
        try {
          existing = JSON.parse(note.fields_json || "{}");
        } catch {
          throw new ProductApiError("CONFLICT");
        }
        custom = JSON.stringify({ ...existing, HintEN: body.fields.HintEN });
      }
      if (note.note_type === "japanese_kana")
        custom = JSON.stringify(
          Object.fromEntries(
            Object.entries(merged).filter(([k]) => !textFields.includes(k)),
          ),
        );
    }
    if (Object.hasOwn(changes, "word") && !changes.word.trim())
      throw new ProductApiError("INVALID_REQUEST");
  }
  const keys = Object.keys(changes);
  await client.query(
    `UPDATE product.notes SET ${keys.map((k, i) => `${k}=$${i + 3},`).join("")}fields_json=$2,version=version+1 WHERE user_id=$1 AND id=$${keys.length + 3}`,
    [context.userId, custom, ...keys.map((k) => changes[k]), note.id],
  );
  if (body.media !== undefined) {
    await client.query(
      "DELETE FROM product.note_media WHERE user_id=$1 AND note_id=$2",
      [context.userId, note.id],
    );
    await attachMedia(client, context, note.id, body.media);
  }
  return getNote(client, context, { params: [String(note.id)] });
}
export async function deleteNote(client, context, { params, query }) {
  const expected = queryVersion(query.get("expected_version"));
  const note = await ownNote(client, context, params[0], true);
  if (note.version !== expected) throw new ProductApiError("STALE_VERSION");
  await client.query("DELETE FROM product.notes WHERE user_id=$1 AND id=$2", [
    context.userId,
    note.id,
  ]);
  return null;
}

// Repair the existing inactive note, never create a replacement with new cards.
export async function repairNote(c,u,{params,body,key}){
 objectOnly(body,['asset_id','expected_version'],['asset_id','expected_version']);version(body.expected_version);
 const note=await ownNote(c,u,params[0],true);if(!note.inactive_reason||note.version!==body.expected_version)throw new ProductApiError('CONFLICT');
 const active=await c.query("SELECT 1 FROM product.jobs WHERE user_id=$1 AND note_id=$2 AND status IN('queued','running')",[u.userId,note.id]);if(active.rowCount)throw new ProductApiError('CONFLICT');
 await ownAsset(c,u,body.asset_id);
 const job=await createGenerationJob(c,u,{key,body:{kind:'dictionary',deck_id:String(note.deck_id),word:plainRich(note.word),mode:'ai',asset_id:body.asset_id}});
 const entry=(await c.query('SELECT batch_id FROM product.note_batch_items WHERE user_id=$1 AND note_id=$2',[u.userId,note.id])).rows[0];
 const batch=entry?await ownBatch(c,u,entry.batch_id):null;
 await c.query("UPDATE product.jobs SET note_id=$3,payload=payload||$4::jsonb WHERE user_id=$1 AND id=$2",[u.userId,job.id,note.id,JSON.stringify({capture:true,expected_version:note.version,...(batch?{batch_id:batch.id,operation:'batch_word'}:{})})]);
 if(batch)await enqueueBatchStage(c,u,batch,'audio',note,{expected_version:note.version+1,replace:!!note.audio,batch_repair:true},1000);
 await c.query("UPDATE product.notes SET inactive_reason='PROCESSING' WHERE user_id=$1 AND id=$2",[u.userId,note.id]);return job;
}
