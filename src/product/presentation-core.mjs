import { japaneseSides } from "./japanese-presentation-core.mjs";
import { englishFront, englishBack } from "./english-presentation.mjs";
import { ProductApiError } from "./errors-core.mjs";
import { typingFront } from "./typing.mjs";

export const presentationTypes = [
  "english_cloze",
  "english_recognition",
  "english_reverse",
  "english_typing",
  "japanese_mining",
  "kana_reading",
];
export function presentationType(note, ord) {
  if (note.note_type === "english_context" && [0, 1, 2, 3].includes(ord))
    return presentationTypes[ord];
  if (note.note_type === "japanese_kiku" && ord === 100)
    return "japanese_mining";
  if (note.note_type === "japanese_kana" && [101, 200].includes(ord))
    return "kana_reading";
  throw new ProductApiError("INVALID_REQUEST");
}
// Presentation deliberately carries no due date, FSRS memory or grading buttons.
export function buildPresentationCore(card, note, assets = [], renderJapanese = japaneseSides) {
  const type = presentationType(note, card.template_ord);
  const sides =
    note.note_type === "english_context"
      ? {
          front: englishFront(type, note, assets),
          back: englishBack(note, assets, type),
        }
      : renderJapanese(type, note, assets);
  const result = {
    format_version: 1,
    card_id: String(card.id),
    card_version: card.version,
    note_version: note.version,
    note_type: note.note_type,
    template_key: type,
    ...sides,
    ...(type === "english_typing" ? typingFront(note, assets) : {}),
  };
  if (JSON.stringify(result).length > 1048576)
    throw new ProductApiError("INVALID_REQUEST");
  return result;
}
