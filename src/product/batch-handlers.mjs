import {
  generationHandlers,
  generationProviders,
} from "./generation-handlers.mjs";
import { readSubtitle, matchSubtitles } from "../note-media-ai.mjs";
import { JobFailure } from "./worker-queue.mjs";
import { ownBatch, batchImages } from "./note-batches.mjs";
import { ownNote } from "./notes.mjs";
import { ownAsset, privateAssetBytes } from "./media.mjs";
import { plainRich } from "./rich-content.mjs";
import { assertReviewedVocabulary } from "../vocabulary-quality.mjs";
// Обычные задания продолжают обслуживаться прежними обработчиками.
// Пакет добавляет лишь зависимости этапов и отдельные подтверждения.
export function batchHandlers({
  mediaRoot,
  providers = generationProviders(),
  recognize = readSubtitle,
  match = matchSubtitles,
} = {}) {
  const handlers = generationHandlers({ mediaRoot, providers }),
    base = handlers.dictionary,
    image = handlers.image,
    audio = handlers.audio;
  const imageData = async (ctx, id) => {
    const a = await ctx.read((c, u) => ownAsset(c, u, id));
    const bytes = await privateAssetBytes(
      mediaRoot,
      { userId: ctx.job.user_id },
      a,
    );
    return `data:${a.mime_type};base64,${bytes.toString("base64")}`;
  };
  const options = (ctx) => ({
    signal: ctx.signal,
    onUsage: (usage) => ctx.recordUsage(usage),
  });
  handlers.dictionary = {
    async prepare(ctx) {
      const p = ctx.job.payload;
      if (!p.batch_id) return base.prepare(ctx);
      if (p.operation === "batch_ocr") {
        const data = await imageData(ctx, p.asset_id);
        await ctx.beginExternal();
        return { subtitle: await recognize(data, options(ctx)) };
      }
      if (p.operation === "batch_match") {
        const data = await ctx.read(async (c, u) => {
          await ownBatch(c, u, p.batch_id);
          const images = await batchImages(c, u, p.batch_id);
          const jobs = (
            await c.query(
              "SELECT payload->>'asset_id' AS asset_id,status,result FROM product.jobs WHERE user_id=$1 AND payload->>'batch_id'=$2 AND payload->>'operation'='batch_ocr' ORDER BY created_at DESC",
              [u.userId, p.batch_id],
            )
          ).rows;
          if (jobs.some((j) => ["queued", "running"].includes(j.status)))
            throw new JobFailure("WAITING_IMAGES", true);
          const words = (
            await c.query(
              "SELECT n.id::text AS item_id,n.word FROM product.note_batch_items i JOIN product.notes n ON n.user_id=i.user_id AND n.id=i.note_id WHERE i.user_id=$1 AND i.batch_id=$2 ORDER BY ordinal",
              [u.userId, p.batch_id],
            )
          ).rows;
          return {
            words,
            images: images
              .map((a) => ({
                image_id: a.asset_id,
                subtitle:
                  jobs.find((j) => j.asset_id === a.asset_id)?.result
                    ?.subtitle || "",
              }))
              .filter((a) => a.subtitle),
          };
        });
        if (!data.images.length)
          return {
            matches: data.words.map((w) => ({
              item_id: w.item_id,
              image_id: "",
              quote: "",
            })),
          };
        await ctx.beginExternal();
        return { matches: await match(data.words, data.images, options(ctx)) };
      }
      if (p.operation === "batch_word") {
        let assetId = p.asset_id;
        const batch = await ctx.read((c, u) => ownBatch(c, u, p.batch_id));
        if (batch.mode === "upload" && !assetId) {
          const j = await ctx.read(
            async (c, u) =>
              (
                await c.query(
                  "SELECT status,result FROM product.jobs WHERE user_id=$1 AND payload->>'batch_id'=$2 AND payload->>'operation'='batch_match' ORDER BY created_at DESC,id DESC LIMIT 1",
                  [u.userId, p.batch_id],
                )
              ).rows[0],
          );
          if (!j || ["queued", "running"].includes(j.status))
            throw new JobFailure("WAITING_IMAGES", true);
          if (j.status !== "completed")
            throw new JobFailure("CONTEXT_MATCH_FAILED");
          assetId = j.result?.matches?.find(
            (m) => m.item_id === String(ctx.job.note_id),
          )?.image_id;
          if (!assetId) return { inactive_reason: "CONTEXT_REQUIRED" };
        }
        const prepared = await base.prepare({
          ...ctx,
          job: {
            ...ctx.job,
            payload: { ...p, ...(assetId ? { asset_id: assetId } : {}) },
          },
        });
        return { ...prepared, batch_asset_id: assetId || null };
      }
      throw new JobFailure("INVALID_BATCH_OPERATION");
    },
    // Сохранение выполняется под блокировкой заметки в транзакции worker.
    // Версия защищает пользовательскую правку, review — смысл и подсказки.
    async apply(c, u, r, { job, ...rest }) {
      const p = job.payload;
      if (!p.batch_id) return base.apply(c, u, r, { job, ...rest });
      if (p.operation !== "batch_word") return r;
      const note = await ownNote(c, u, String(job.note_id), true);
      if (note.version !== p.expected_version)
        throw new JobFailure("STALE_VERSION");
      if (r.inactive_reason) {
        await c.query(
          "UPDATE product.notes SET inactive_reason=$3 WHERE user_id=$1 AND id=$2",
          [u.userId, note.id, r.inactive_reason],
        );
        return r;
      }
      const fields = r.reviewed_fields;
      assertReviewedVocabulary(fields);
      const batch = await ownBatch(c, u, p.batch_id),
        keys = [
          "word",
          "transcription",
          "meaning_en",
          "meaning_ru",
          "sentence",
          "extra",
          "synonyms",
          "fields_json",
        ];
      await c.query(
        `UPDATE product.notes SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(",")},version=version+1,inactive_reason=$${keys.length + 3} WHERE user_id=$1 AND id=$2`,
        [
          u.userId,
          note.id,
          ...keys.map((k) => fields[k] || ""),
          "GENERATING_AUDIO",
        ],
      );
      if (r.batch_asset_id) {
        await ownAsset(c, u, r.batch_asset_id, true);
        await c.query(
          "DELETE FROM product.note_media WHERE user_id=$1 AND note_id=$2 AND role='image'",
          [u.userId, note.id],
        );
        await c.query(
          "INSERT INTO product.note_media(user_id,note_id,asset_id,role) VALUES($1,$2,$3,'image')",
          [u.userId, note.id, r.batch_asset_id],
        );
        await c.query(
          "UPDATE product.notes SET image=$3 WHERE user_id=$1 AND id=$2",
          [u.userId, note.id, `<img src="${r.batch_asset_id}">`],
        );
      }
      return {
        note_id: String(note.id),
        word: plainRich(fields.word),
        ready: false,
      };
    },
  };
  // Не активируем заметку без обязательного звука. После исправления кадра
  // заменяется только его собственная озвучка, а карточки/расписание остаются.
  handlers.audio = {
    async prepare(ctx) {
      if (ctx.job.payload.batch_id) {
        const note = await ctx.read((c, u) =>
          ownNote(c, u, String(ctx.job.note_id)),
        );
        if (["QUEUED", "PROCESSING", "WAITING"].includes(note.inactive_reason))
          throw new JobFailure("WAITING_TEXT", true);
        if (note.inactive_reason !== "GENERATING_AUDIO")
          throw new JobFailure("NO_APPROVED_NOTE");
      }
      return audio.prepare(ctx);
    },
    async apply(c, u, r, args) {
      const out = await audio.apply(c, u, r, args);
      if (args.job.payload.batch_id) {
        const b = await ownBatch(c, u, args.job.payload.batch_id);
        await c.query(
          "UPDATE product.notes SET inactive_reason=$3 WHERE user_id=$1 AND id=$2",
          [
            u.userId,
            args.job.note_id,
            b.mode === "generate" && !args.job.payload.batch_repair
              ? "GENERATING_IMAGE"
              : "",
          ],
        );
      }
      return out;
    },
  };
  handlers.image = {
    async prepare(ctx) {
      if (ctx.job.payload.batch_id) {
        const note = await ctx.read((c, u) =>
          ownNote(c, u, String(ctx.job.note_id)),
        );
        if (note.inactive_reason === "GENERATING_AUDIO")
          throw new JobFailure("WAITING_AUDIO", true);
        if (["QUEUED", "PROCESSING", "WAITING"].includes(note.inactive_reason))
          throw new JobFailure("WAITING_TEXT", true);
        if (note.inactive_reason && note.inactive_reason !== "GENERATING_IMAGE")
          throw new JobFailure("NO_APPROVED_NOTE");
      }
      return image.prepare(ctx);
    },
    async apply(c, u, r, args) {
      const out = await image.apply(c, u, r, args);
      if (args.job.payload.batch_id)
        await c.query(
          "UPDATE product.notes SET inactive_reason='' WHERE user_id=$1 AND id=$2",
          [u.userId, args.job.note_id],
        );
      return out;
    },
  };
  return handlers;
}
