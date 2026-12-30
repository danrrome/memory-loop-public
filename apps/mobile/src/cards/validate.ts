import { safeLink } from "./links";
import type { CardPresentation, RichNode } from "./types";
const tags = new Set([
  "p",
  "div",
  "span",
  "strong",
  "em",
  "u",
  "s",
  "mark",
  "br",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "ruby",
  "rt",
  "details",
  "summary",
  "a",
]);
const roles = new Set([
  "prompt",
  "hint",
  "word",
  "transcription",
  "meaning",
  "translation",
  "context",
  "usage",
  "synonyms",
  "source",
  "reading",
  "notes",
  "image",
  "pronunciation",
  "pitch",
  "kanji",
  "related",
  "frequency",
  "category",
]);
export function isPresentation(value: unknown): value is CardPresentation {
  if (!value || typeof value !== "object") return false;
  const p = value as CardPresentation;
  if (
    p.format_version !== 1 ||
    !/^\d+$/.test(p.card_id) ||
    !Number.isSafeInteger(p.card_version) ||
    p.card_version < 1 ||
    !Number.isSafeInteger(p.note_version) ||
    p.note_version < 1 ||
    !["english_context", "japanese_kiku", "japanese_kana"].includes(
      p.note_type,
    ) ||
    ![
      "english_cloze",
      "english_recognition",
      "english_reverse",
      "english_typing",
      "japanese_mining",
      "kana_reading",
    ].includes(p.template_key)
  )
    return false;
  if (p.automaticity !== undefined && (!Number.isInteger(p.automaticity) || p.automaticity<0 || p.automaticity>10)) return false;
  if (p.typing?.hints !== undefined && typeof p.typing.hints !== "boolean") return false;
  if (p.template_key === 'english_typing' && (!p.typing || typeof p.typing.answer !== 'string' || p.typing.answer.length > 512 || !/[\p{L}\p{N}]/u.test(p.typing.answer) || Array.from(p.typing.answer).filter(c => /[\p{L}\p{N}]/u.test(c)).length > 200)) return false;
  let count = 0;
  function nodes(list: unknown, depth = 0): list is RichNode[] {
    return (
      depth <= 20 &&
      Array.isArray(list) &&
      list.every((n) => {
        if (++count > 8192 || !n || typeof n !== "object") return false;
        if (n.type === "audio")
          return (
            /^[0-9a-f-]{36}$/.test(n.asset_id) &&
            /^audio\/(mpeg|ogg|wav|flac)$/.test(n.mime_type) &&
            ["word", "sentence", undefined].includes(n.label) &&
            (n.ai_generated === undefined ||
              typeof n.ai_generated === "boolean") &&
            Object.keys(n).every((k) =>
              [
                "type",
                "asset_id",
                "mime_type",
                "label",
                "ai_generated",
              ].includes(k),
            )
          );
        if (n.type === "image")
          return (
            /^[0-9a-f-]{36}$/.test(n.asset_id) &&
            /^image\/(png|jpeg|webp|gif)$/.test(n.mime_type) &&
            (n.ai_generated === undefined ||
              typeof n.ai_generated === "boolean") &&
            Object.keys(n).every((k) =>
              ["type", "asset_id", "mime_type", "ai_generated"].includes(k),
            )
          );
        if (n.type === "text")
          return (
            typeof n.text === "string" &&
            n.text.length <= 131072 &&
            Object.keys(n).every((k) => ["type", "text"].includes(k))
          );
        return (
          n.type === "element" &&
          tags.has(n.tag) &&
          Object.keys(n).every((k) =>
            ["type", "tag", "children", "href"].includes(k),
          ) &&
          (n.href === undefined ||
            (n.tag === "a" && safeLink(n.href) !== null)) &&
          nodes(n.children, depth + 1)
        );
      })
    );
  }
  return [p.front, p.back].every(
    (side) =>
      side &&
      Array.isArray(side.blocks) &&
      side.blocks.length <= 32 &&
      side.blocks.every((b) => b && roles.has(b.role) && nodes(b.nodes)),
  );
}
