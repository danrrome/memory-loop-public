import {
  imageNodes,
  audioNodes,
  mediaResolver,
} from "./presentation-media.mjs";
import {
  prepareCardExtraForDisplay,
  cardSourceForDisplay,
  audioInfoForDisplay,
} from "../card-display.mjs";
import { renderPronunciationAudioInfo } from "../pronunciation-audio-display.mjs";
import { richContent, richText, plainRich } from "./rich-content.mjs";
import { answerLeaks } from "../vocabulary-hint.mjs";
export const textNode = (text) => ({ type: "text", text });
export const block = (role, nodes) => ({ role, nodes });
function movieSource(note) {
  // The path comes from the owned deck joined by ownNote, not from note text.
  const movies = String(note.presentation_deck_path || "")
    .split("::")
    .some((part) => part.trim().toLowerCase() === "movies");
  // Preserve the captured title; never invent an import/example source label.
  return movies ? cardSourceForDisplay(note.source) : "";
}
function pronunciationBlocks(note, assets) {
  const audio = audioNodes(note.audio, assets);
  const info = note.audio || note.audio_meta
    ? richContent(audioInfoForDisplay(renderPronunciationAudioInfo(note.audio_meta, note.audio))) : [];
  return audio.length || info.length ? [block('pronunciation', [...audio, ...info])] : [];
}
const escape = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function redactAnswer(word, text) {
  const forms = answerLeaks(plainRich(word), text).sort(
    (a, b) => b.length - a.length,
  );
  for (const form of forms)
    text = text.replace(
      new RegExp(`(^|[^A-Za-z])(${escape(form)})(?=$|[^A-Za-z])`, "gi"),
      (_, prefix) => prefix + "[…]",
    );
  return text;
}
export function clozeFront(note) {
  function hide(nodes) {
    return nodes.map((n) =>
      n.type === "text"
        ? n
        : ["strong", "mark"].includes(n.tag)
          ? textNode("[…]")
          : { ...n, children: hide(n.children), href: undefined },
    );
  }
  let prompt = redactAnswer(
    note.word,
    richText(hide(richContent(note.sentence))).trim(),
  );
  if (!prompt.includes("[…]")) prompt = "[…]";
  let hint = "";
  try {
    const custom = JSON.parse(note.fields_json || "{}");
    hint = typeof custom.HintEN === "string" ? custom.HintEN : "";
  } catch {}
  hint = plainRich(hint || note.meaning_en);
  const blocks = [block("prompt", [textNode(prompt)])];
  if (hint && !answerLeaks(plainRich(note.word), hint).length)
    blocks.push(block("hint", [textNode(hint)]));
  return { blocks };
}
export function englishFront(type, note, assets = []) {
  let front = { blocks: [] };
  if (type === "english_cloze") front = clozeFront(note);
  if (type === "english_recognition")
    front = { blocks: [block("prompt", [textNode(plainRich(note.word))])] };
  if (type === "english_reverse")
    front = {
      blocks: [
        block("prompt", [
          textNode(redactAnswer(note.word, plainRich(note.meaning_ru)) || "…"),
        ]),
      ],
    };
  const images = imageNodes(note.image, assets);
  if (["english_cloze", "english_recognition"].includes(type) && images.length)
    front.blocks.push(block("image", images));
  if (type === "english_recognition") {
    if (plainRich(note.transcription)) front.blocks.splice(1, 0, block('transcription', [textNode(plainRich(note.transcription))]));
    front.blocks.splice(plainRich(note.transcription) ? 2 : 1, 0, ...pronunciationBlocks(note, assets));
  }
  if (type === 'english_cloze') {
    const source = richContent(movieSource(note));
    if (richText(source).trim()) front.blocks.push(block('source', source));
  }
  return front;
}

export function englishBack(note, assets = [], type = 'english_recognition') {
  const resolveMedia = mediaResolver(assets);
  const blocks = [block("word", [textNode(plainRich(note.word))])];
  if (plainRich(note.transcription))
    blocks.push(
      block("transcription", [textNode(plainRich(note.transcription))]),
    );
  blocks.push(...pronunciationBlocks(note, assets));
  for (const [role, field] of [
    ["meaning", "meaning_en"],
    ["translation", "meaning_ru"],
    ["context", "sentence"],
  ]) {
    const nodes = richContent(note[field], { resolveMedia });
    if (richText(nodes).trim()) blocks.push(block(role, nodes));
  }
  const images = imageNodes(note.image, assets);
  if (images.length) blocks.push(block("image", images));
  for (const [role, value] of [
    ["usage", prepareCardExtraForDisplay(note.extra, note.word, note.sentence)],
    ["source", cardSourceForDisplay(note.source, note.extra)],
    ["synonyms", note.synonyms],
  ]) {
    const nodes = richContent(value, { resolveMedia });
    if (richText(nodes).trim()) blocks.push(block(role, nodes));
  }
  if (type === 'english_cloze') {
    const context = blocks.findIndex(b => b.role === 'context');
    if (context >= 0) blocks.unshift(...blocks.splice(context, 1));
  }
  return { blocks };
}
