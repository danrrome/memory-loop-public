import { objectOnly, uuidId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
export const textFields = [
  "word",
  "transcription",
  "meaning_en",
  "meaning_ru",
  "sentence",
  "audio",
  "image",
  "source",
  "extra",
  "synonyms",
  "audio_meta",
];
const japanese = [
  "Expression",
  "ExpressionReading",
  "ExpressionFurigana",
  "ExpressionAudio",
  "MainDefinition",
  "Sentence",
  "SentenceFurigana",
  "SentenceTranslation",
  "SentenceAudio",
  "Picture",
  "Notes",
  "PitchAccent",
  "PitchAccentNotes",
  "Frequency",
  "KanjiDetails",
  "RelatedWords",
];
const kana = [
  "ScriptTitle",
  "Category",
  "Question",
  "AudioLabel",
  "VoiceLabel",
];
export const modelOrds = {
  english_context: [0, 1, 2, 3],
  japanese_kiku: [100],
  japanese_kana: [200],
};
export function validateFields(type, fields) {
  const allowed =
    type === "english_context"
      ? [...textFields, "HintEN"]
      : type === "japanese_kiku"
        ? japanese
        : type === "japanese_kana"
          ? [...textFields, ...kana]
          : null;
  if (!allowed) throw new ProductApiError("INVALID_REQUEST");
  objectOnly(fields, allowed);
  if (
    !Object.keys(fields).length ||
    Object.keys(fields).length > 64 ||
    Object.values(fields).some((v) => typeof v !== "string" || v.length > 16384)
  )
    throw new ProductApiError("INVALID_REQUEST");
  return fields;
}
export function canonicalFields(type, fields) {
  if (type !== "japanese_kiku")
    return Object.fromEntries(textFields.map((k) => [k, fields[k] || ""]));
  return {
    word: fields.Expression || "",
    transcription: fields.ExpressionReading || "",
    meaning_en: fields.MainDefinition || "",
    meaning_ru: fields.MainDefinition || "",
    sentence: fields.Sentence || "",
    audio: fields.ExpressionAudio || "",
    image: fields.Picture || "",
    extra: fields.Notes || "",
    source: "",
    synonyms: "",
    audio_meta: "",
  };
}
export async function ensureTemplates(client, context, type) {
  for (const ord of modelOrds[type])
    await client.query(
      "INSERT INTO product.templates(user_id,ord,name,front,back,css) VALUES($1,$2,'Context','{{Word}}','{{Sentence}}','') ON CONFLICT DO NOTHING",
      [context.userId, ord],
    );
}
export async function attachMedia(client, context, noteId, media) {
  if (media === undefined) return;
  if (!Array.isArray(media) || media.length > 64)
    throw new ProductApiError("INVALID_REQUEST");
  for (const item of media) {
    objectOnly(item, ["id", "field", "kind"], ["id", "field", "kind"]);
    uuidId(item.id);
    if (
      !["image", "audio"].includes(item.kind) ||
      typeof item.field !== "string" ||
      !item.field ||
      item.field.length > 64
    )
      throw new ProductApiError("INVALID_REQUEST");
    if (
      !(
        await client.query(
          "SELECT id FROM product.media_assets WHERE user_id=$1 AND id=$2",
          [context.userId, item.id],
        )
      ).rowCount
    )
      throw new ProductApiError("NOT_FOUND");
    await client.query(
      "INSERT INTO product.note_media(user_id,note_id,asset_id,role) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [context.userId, noteId, item.id, item.kind],
    );
  }
}
