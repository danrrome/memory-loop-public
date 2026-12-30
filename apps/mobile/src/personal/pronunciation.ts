import type { AssetNode, CardSide } from "../cards/types";
import type { Note } from "../notes/types";
import type { Sense } from "./meanings";
import { plainTypingText } from "../../../../src/typing-card-core.mjs";

// An optional reading belongs to a meaning on this note. Never look up a file
// by spelling alone. Two decks can teach the same spelling in different ways.
export function readingFor(note: Note, sense: Sense) {
  const r = sense.reading;
  if (!r || typeof r.headword !== "string" || typeof r.ipa !== "string" ||
      !r.ipa.trim() || r.ipa.length > 180 || typeof r.asset_id !== "string" ||
      r.headword !== plainTypingText(note.fields.word || "")) return undefined;
  if (!note.media.some(m => m.kind === "audio" && m.id === r.asset_id)) return undefined;
  return r;
}

// Selecting a typing card changes its answer side only. Without an alternate
// reading an older collection keeps using the pronunciation on the note.
export function fieldsForMeaning(note: Note, sense?: Sense): Record<string,string> {
  if (!sense) return note.fields;
  const fields = { ...note.fields, meaning_ru: sense.ru, meaning_en: sense.en, sentence: sense.example };
  if (!sense.reading) return fields;
  const reading = readingFor(note, sense);
  return {
    ...fields,
    transcription: reading?.ipa ?? "",
    // Only local note attachments can be resolved by the presentation layer.
    audio: reading ? "[sound:" + reading.asset_id + "]" : "[sound:missing-reading]",
    audio_meta: reading ? note.fields.audio_meta || "" : "",
  };
}

// On recognition the front uses the main reading. Put a different reading
// immediately below its own translation on the back, with a separate player.
export function appendMeaningReadings(
  back: CardSide, note: Note, senses: Sense[], playable: Map<string, AssetNode>,
) {
  const index = back.blocks.findIndex(b => b.role === "translation");
  if (index < 0) return;
  const main = back.blocks[index];
  // Several glosses can share the same alternate recording, for example
  // two noun meanings and one verb. Render a single play button per sound.
  const groups = new Map<string, typeof main>();
  let position = index + 1;
  for (const sense of senses) {
    const reading = readingFor(note, sense);
    if (!reading || reading.ipa === note.fields.transcription) {
      main.nodes.push({ type: "text", text: "\n• " + sense.ru });
      continue;
    }
    const group = groups.get(reading.asset_id);
    if (group) {
      group.nodes.push({type:"text",text:"\n• " + sense.ru});
      continue;
    }
    const translation: typeof main = {
      role: "translation", nodes: [{ type: "text", text: sense.ru + "  " + reading.ipa }],
    };
    groups.set(reading.asset_id, translation);
    back.blocks.splice(position++, 0, translation);
    const audio = playable.get(reading.asset_id);
    if (audio?.type === "audio") {
      back.blocks.splice(position++, 0, { role: "pronunciation", nodes: [audio] });
    }
  }
}
