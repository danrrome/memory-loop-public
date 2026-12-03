import type { CardPresentation, AssetNode } from "../cards/types";
import type { Note } from "../notes/types";
import { buildPresentationCore, type PortablePresentationAsset } from "../../../../src/product/presentation-core.mjs";
import { isPresentation } from "../cards/validate";
import { personalPresentationNote } from "../../../../src/personal-note.mjs";
import { buildTypingCard, plainTypingText, normalizeTypedAnswer } from "../../../../src/typing-card-core.mjs";

// Manual fields are escaped when saved by the existing editor. Decode entities
// into text nodes, never into executable HTML or an unrestricted WebView.
export const plain = (value = "") => plainTypingText(value);
export const normalizeAnswer = (s: string) => normalizeTypedAnswer(plain(s));
export function localTyping(f: Record<string, string>) {
  try { return buildTypingCard({ ...f, word: f.word, fields_json: JSON.stringify(f) }); }
  catch { return { answer: plain(f.word), promptHtml: "[…]" }; }
}
// Use the same safe rich-text/media builder as Service. Only data adapters
// differ: local SQLite supplies immutable media IDs and stored Japanese ruby.
export function localPresentation(card: { id: string; version: number; ord: number }, note: Note, path: string,
  media: Array<AssetNode | PortablePresentationAsset> = [], study: Record<string, string> = {}): CardPresentation {
  const assets: PortablePresentationAsset[] = media.map(a => "asset_id" in a
    ? { id: a.asset_id, kind: a.type, mime_type: a.mime_type, path: a.asset_id } : a);
  const result = buildPresentationCore({ id: card.id, version: card.version, template_ord: card.ord },
    personalPresentationNote(note.fields, note.note_type, note.version, path, study), assets);
  if (!isPresentation(result)) throw Error("INVALID_LOCAL_PRESENTATION");
  return result;
}
