import { assertReviewedVocabulary } from "../vocabulary-quality.mjs";
import { randomUUID } from "node:crypto";
import { objectOnly, uuidId, resourceId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
import { ownDeck } from "./decks.mjs";
import { createNote, ownNote } from "./notes.mjs";
import { ownAsset } from "./media.mjs";
import { requireAiConsent } from "./privacy/consent.mjs";
import {
  checkGenerationBudget,
  reserveGeneration,
} from "./generation-budget.mjs";
const pending = [
  "WAITING",
  "QUEUED",
  "PROCESSING",
  "GENERATING_AUDIO",
  "GENERATING_IMAGE",
];
// Проверяем владельца в SQL, а не только на экране. FOR UPDATE нужен
// изменяющим запросам: два устройства не должны запустить один этап дважды.
export async function ownBatch(c, u, id, lock = false) {
  uuidId(id);
  const b = (
    await c.query(
      `SELECT * FROM product.note_batches WHERE user_id=$1 AND id=$2 ${lock ? "FOR UPDATE" : ""}`,
      [u.userId, id],
    )
  ).rows[0];
  if (!b) throw new ProductApiError("NOT_FOUND");
  return b;
}
// Each item has its own durable note and job. A failed hundredth item cannot
// roll back the first99, and request receipts never recreate the same batch.
export async function createBatch(c, u, { body, now }) {
  objectOnly(
    body,
    ["deck_id", "words", "mode", "style", "expected_images"],
    ["deck_id", "words", "mode"],
  );
  resourceId(body.deck_id);
  if (
    !Array.isArray(body.words) ||
    !body.words.length ||
    body.words.length > 100 ||
    body.words.some(
      (w) => typeof w !== "string" || !w.trim() || w.length > 200,
    ) ||
    !["none", "upload", "generate"].includes(body.mode)
  )
    throw new ProductApiError("INVALID_REQUEST");
  const count = body.expected_images || 0,
    style = body.style || "";
  if (
    !Number.isInteger(count) ||
    count < 0 ||
    count > 100 ||
    typeof style !== "string" ||
    style.length > 4000 ||
    (body.mode === "upload" ? count === 0 : count !== 0)
  )
    throw new ProductApiError("INVALID_REQUEST");
  const deck = await ownDeck(c, u, body.deck_id, true);
  if (
    body.mode === "generate" &&
    (/(?:^|::)movies(?:$|::)/i.test(deck.path) || !style.trim())
  )
    throw new ProductApiError("INVALID_REQUEST");
  await requireAiConsent(c, u);
  const id = randomUUID();
  await c.query(
    "INSERT INTO product.note_batches(id,user_id,deck_id,mode,style,expected_images) VALUES($1,$2,$3,$4,$5,$6)",
    [id, u.userId, body.deck_id, body.mode, style.trim(), count],
  );
  for (const [ordinal, word] of body.words.entries()) {
    const note = await createNote(c, u, {
      body: {
        deck_id: body.deck_id,
        note_type: "english_context",
        fields: { word: word.trim() },
      },
      now,
      inactiveReason: "WAITING",
    });
    await c.query(
      "INSERT INTO product.note_batch_items(user_id,batch_id,note_id,ordinal) VALUES($1,$2,$3,$4)",
      [u.userId, id, note.id, ordinal],
    );
  }
  return getBatch(c, u, { params: [id] });
}
// Регистрация отделена от загрузки байтов. Повтор номера с тем же asset_id
// возвращает подтверждение; другой файл под тем же номером отклоняется.
export async function registerBatchImage(c, u, { params, body }) {
  objectOnly(body, ["ordinal", "asset_id"], ["ordinal", "asset_id"]);
  const b = await ownBatch(c, u, params[0], true);
  if (
    b.mode !== "upload" ||
    !Number.isInteger(body.ordinal) ||
    body.ordinal < 0 ||
    body.ordinal >= b.expected_images
  )
    throw new ProductApiError("INVALID_REQUEST");
  const a = await ownAsset(c, u, body.asset_id, true);
  if (!/^image\/(png|jpeg|webp)$/.test(a.mime_type))
    throw new ProductApiError("INVALID_REQUEST");
  const old = (
    await c.query(
      "SELECT asset_id FROM product.note_batch_images WHERE user_id=$1 AND batch_id=$2 AND ordinal=$3",
      [u.userId, b.id, body.ordinal],
    )
  ).rows[0];
  if (old && old.asset_id !== a.id) throw new ProductApiError("CONFLICT");
  await c.query(
    "INSERT INTO product.note_batch_images(user_id,batch_id,ordinal,asset_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    [u.userId, b.id, body.ordinal, a.id],
  );
  return { registered: true, asset_id: a.id, ordinal: body.ordinal };
}
export async function batchImages(c, u, id) {
  return (
    await c.query(
      "SELECT i.*,a.mime_type FROM product.note_batch_images i JOIN product.media_assets a ON a.user_id=i.user_id AND a.id=i.asset_id WHERE i.user_id=$1 AND i.batch_id=$2::uuid ORDER BY ordinal",
      [u.userId, id],
    )
  ).rows;
}
export async function getBatch(c, u, { params }) {
  const b = await ownBatch(c, u, params[0]);
  const notes = (
    await c.query(
      `SELECT n.id::text,n.word,n.version,n.inactive_reason,i.ordinal,
 (SELECT jsonb_build_object('asset_id',a.id,'mime_type',a.mime_type) FROM product.note_media m JOIN product.media_assets a ON a.id=m.asset_id AND a.user_id=m.user_id WHERE m.user_id=n.user_id AND m.note_id=n.id AND m.role='image' ORDER BY a.created_at DESC LIMIT 1) AS image,
 (SELECT jsonb_build_object('id',j.id,'status',j.status,'error_code',j.error_code,'kind',j.kind) FROM product.jobs j WHERE j.user_id=n.user_id AND j.note_id=n.id AND j.payload->>'batch_id'=$2 ORDER BY j.created_at DESC,j.id DESC LIMIT 1) AS job
 FROM product.note_batch_items i JOIN product.notes n ON n.user_id=i.user_id AND n.id=i.note_id WHERE i.user_id=$1 AND i.batch_id=$2::uuid ORDER BY i.ordinal`,
      [u.userId, b.id],
    )
  ).rows;
  const activity = (
    await c.query(
      "SELECT count(*) FILTER(WHERE status IN('queued','running'))::int AS active,count(*) FILTER(WHERE status='queued' AND available_at='infinity')::int AS paused FROM product.jobs WHERE user_id=$1 AND payload->>'batch_id'=$2",
      [u.userId, b.id],
    )
  ).rows[0];
  return {
    id: b.id,
    deck_id: String(b.deck_id),
    mode: b.mode,
    style: b.style,
    expected_images: b.expected_images,
    uploaded_images: (await batchImages(c, u, b.id)).length,
    running_jobs: activity.active,
    blocked_reason: activity.paused ? "AI_CREDITS_EXHAUSTED" : "",
    items: notes.map((n) => ({
      ...n,
      status: !n.inactive_reason
        ? "ready"
        : pending.includes(n.inactive_reason)
          ? "waiting"
          : "inactive",
    })),
  };
}
export async function listBatches(c, u) {
  return {
    items: (
      await c.query(
        "SELECT id,mode,style,deck_id::text,created_at FROM product.note_batches WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30",
        [u.userId],
      )
    ).rows,
  };
}
// Лимит резервируется в той же транзакции, что и задание. Сто попыток
// относятся только к ожиданию предпосылок: после external_started_at
// прежний worker никогда сам не повторяет платный запрос.
export async function enqueueBatchStage(c, u, b, kind, note, payload, order) {
  await checkGenerationBudget(c, u, kind);
  const id = randomUUID(),
    created = new Date(Date.now() + order).toISOString();
  const job = (
    await c.query(
      "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,deck_id,note_id,payload,max_attempts,created_at) VALUES($1,$2,$3,$1,$4,$5,$6,100,$7) RETURNING *",
      [
        id,
        u.userId,
        kind,
        b.deck_id,
        note?.id || null,
        { ...payload, batch_id: b.id, mode: "ai" },
        created,
      ],
    )
  ).rows[0];
  await reserveGeneration(c, u, job);
  return id;
}
export async function runBatch(c, u, { params, body }) {
  objectOnly(body, ["sample", "regenerate_ids", "style", "repair"], []);
  const b = await ownBatch(c, u, params[0], true);
  await requireAiConsent(c, u);
  // Re-enabling AI and explicitly resuming replaces cancelled, unstarted work.
  // It never revives a running or already paid request automatically.
  await c.query(
    "UPDATE product.jobs SET status='cancelled',error_code='CANCELLED',completed_at=now() WHERE user_id=$1 AND payload->>'batch_id'=$2 AND status='queued' AND cancel_requested_at IS NOT NULL",
    [u.userId, b.id],
  );
  if (body.sample !== undefined && typeof body.sample !== "boolean")
    throw new ProductApiError("INVALID_REQUEST");
  if (
    body.style !== undefined &&
    (typeof body.style !== "string" ||
      !body.style.trim() ||
      body.style.length > 4000)
  )
    throw new ProductApiError("INVALID_REQUEST");
  if (body.style !== undefined) {
    await c.query(
      "UPDATE product.note_batches SET style=$3 WHERE user_id=$1 AND id=$2",
      [u.userId, b.id, body.style.trim()],
    );
    b.style = body.style.trim();
  }
  const items = (
    await c.query(
      "SELECT n.*,i.ordinal FROM product.note_batch_items i JOIN product.notes n ON n.user_id=i.user_id AND n.id=i.note_id WHERE i.user_id=$1 AND i.batch_id=$2::uuid ORDER BY ordinal FOR UPDATE OF n",
      [u.userId, b.id],
    )
  ).rows;
  const regen = body.regenerate_ids;
  if (
    regen !== undefined &&
    (!Array.isArray(regen) ||
      !regen.length ||
      regen.length > 100 ||
      new Set(regen).size !== regen.length ||
      b.mode !== "generate" ||
      regen.some(
        (id) => !items.some((n) => String(n.id) === id && !n.inactive_reason),
      ))
  )
    throw new ProductApiError("INVALID_REQUEST");
  let repair = null;
  if (body.repair) {
    objectOnly(body.repair, ["note_id", "asset_id"], ["note_id", "asset_id"]);
    repair = items.find(
      (n) => String(n.id) === body.repair.note_id && n.inactive_reason,
    );
    if (!repair) throw new ProductApiError("INVALID_REQUEST");
    const a = await ownAsset(c, u, body.repair.asset_id);
    if (!/^image\/(png|jpeg|webp)$/.test(a.mime_type))
      throw new ProductApiError("INVALID_REQUEST");
  }
  await c.query(
    "UPDATE product.jobs SET available_at=now() WHERE user_id=$1 AND payload->>'batch_id'=$2 AND status='queued' AND available_at='infinity'",
    [u.userId, b.id],
  );
  let matchId = null,
    order = 0;
  if (b.mode === "upload" && !repair) {
    let redoMatch = false;
    const images = await batchImages(c, u, b.id);
    if (images.length !== b.expected_images)
      throw new ProductApiError("CONFLICT");
    for (const image of images) {
      const old = (
        await c.query(
          "SELECT id FROM product.jobs WHERE user_id=$1 AND payload->>'batch_id'=$2 AND payload->>'operation'='batch_ocr' AND payload->>'asset_id'=$3 AND status IN('queued','running','completed') LIMIT 1",
          [u.userId, b.id, image.asset_id],
        )
      ).rows[0];
      if (!old) {
        redoMatch = true;
        await enqueueBatchStage(
          c,
          u,
          b,
          "dictionary",
          null,
          { operation: "batch_ocr", asset_id: image.asset_id },
          order++,
        );
      }
    }
    const old = (
      await c.query(
        "SELECT id,status FROM product.jobs WHERE user_id=$1 AND payload->>'batch_id'=$2 AND payload->>'operation'='batch_match' AND status IN('queued','running','completed') ORDER BY created_at DESC LIMIT 1",
        [u.userId, b.id],
      )
    ).rows[0];
    matchId =
      (old && (!redoMatch || old.status !== "completed") ? old.id : null) ||
      (await enqueueBatchStage(
        c,
        u,
        b,
        "dictionary",
        null,
        { operation: "batch_match" },
        order++,
      ));
  }
  // Обрабатываем слово целиком: текст → голос → фото. Поэтому готовые
  // результаты появляются по одному, а не только после разбора всего списка.
  let submitted = 0;
  for (const note of items) {
    if (repair && note.id !== repair.id) continue;
    if (regen ? !regen.includes(String(note.id)) : !note.inactive_reason)
      continue;
    if (body.sample && submitted >= 3) break;
    if (note.inactive_reason && !pending.includes(note.inactive_reason)) {
      // A failed prerequisite invalidates only its unstarted dependants.
      // Keep completed checkpoints and never cancel a paid running request.
      await c.query(
        "UPDATE product.jobs SET status='cancelled',error_code='SUPERSEDED_RETRY',cancel_requested_at=now(),completed_at=now() WHERE user_id=$1 AND note_id=$2 AND status='queued'",
        [u.userId, note.id],
      );
    }
    const active = await c.query(
      "SELECT 1 FROM product.jobs WHERE user_id=$1 AND note_id=$2 AND status IN('queued','running')",
      [u.userId, note.id],
    );
    if (active.rowCount) continue;
    // A successful text checkpoint is reused after an image failure. Only the
    // missing stage is billed again; no second note or set of cards is created.
    let approved = false;
    try {
      assertReviewedVocabulary(note);
      approved = true;
    } catch {}
    const wordJob = !regen && (!approved || !!repair);
    const audioJob = !regen && (!note.audio || wordJob);
    if (wordJob)
      await enqueueBatchStage(
        c,
        u,
        b,
        "dictionary",
        note,
        {
          operation: "batch_word",
          word: note.word,
          source: "",
          sentence: "",
          expected_version: note.version,
          match_job_id: matchId,
          ...(repair ? { asset_id: body.repair.asset_id } : {}),
        },
        order++,
      );
    if (audioJob)
      await enqueueBatchStage(
        c,
        u,
        b,
        "audio",
        note,
        {
          expected_version: note.version + (wordJob ? 1 : 0),
          wait_for_text: wordJob,
          replace: !!note.audio,
          batch_repair: !!repair,
        },
        order++,
      );
    if (
      b.mode === "generate" &&
      /(?:^|::)movies(?:$|::)/i.test(
        (await ownDeck(c, u, String(note.deck_id))).path,
      )
    )
      throw new ProductApiError("CONFLICT");
    if (b.mode === "generate" && !repair)
      await enqueueBatchStage(
        c,
        u,
        b,
        "image",
        note,
        {
          expected_version:
            note.version + (wordJob ? 1 : 0) + (audioJob ? 1 : 0),
          style: b.style,
          replace: !!regen,
          wait_for_text: wordJob,
        },
        order++,
      );
    if (!regen)
      await c.query(
        "UPDATE product.notes SET inactive_reason=$3 WHERE user_id=$1 AND id=$2",
        [
          u.userId,
          note.id,
          wordJob
            ? "QUEUED"
            : audioJob
              ? "GENERATING_AUDIO"
              : "GENERATING_IMAGE",
        ],
      );
    submitted++;
  }
  return { ...(await getBatch(c, u, { params: [b.id] })), submitted };
}
