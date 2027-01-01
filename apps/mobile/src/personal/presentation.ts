import type { CardPresentation, AssetNode } from "../cards/types";
import { typingClue } from "./typing-clues";
import { markExample } from "./example-highlight";
import { blankTarget, type Sense } from "./meanings";
import { meaningImage } from "./meaning-images";
import { fieldsForMeaning, appendMeaningReadings, readingFor } from "./pronunciation";
import { answerLeaks } from "../../../../src/vocabulary-hint.mjs";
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
  // The answer is always the whole headword. A sentence never gets to
  // change it to an inflected form or a synonym in the reference section.
  const answer = plain(f.word);
  // Prefer explicit target spans to guesses about where a phrase ends.
  let promptHtml = "";
  if (!promptHtml && f.sentence) {
    try {
      const original=buildTypingCard({...f,word:f.word,fields_json:JSON.stringify(f)});
      if (normalizeAnswer(original.answer)===normalizeAnswer(answer))promptHtml=plain(original.promptHtml);
    } catch { /* No safe matching gap. Keep the translation available. */ }
  }
  if (!promptHtml) promptHtml=blankTarget(f.sentence,answer);
  if (answerLeaks(answer,promptHtml).length)promptHtml="";
  return { answer, promptHtml };

}
// Use the same safe rich-text/media builder as Service. Only data adapters
// differ: local SQLite supplies immutable media IDs and stored Japanese ruby.
export function localPresentation(card: { id: string; version: number; ord: number }, note: Note, path: string,
  media: Array<AssetNode | PortablePresentationAsset> = [], study: Record<string, string> = {}, meanings?: {units:Sense[];specific?:Sense}): CardPresentation {
  const all: PortablePresentationAsset[] = media.map(a => "asset_id" in a
    ? { id: a.asset_id, kind: a.type, mime_type: a.mime_type, path: a.asset_id } : a);
  const specific=meanings?.specific;
  // Filter before the shared renderer can fall back to the only image.
  const index=specific ? meanings!.units.indexOf(specific) : undefined;
  const selected=meaningImage(note,index);
  const assets=all.filter(a=>a.kind!=="image" || (specific ? a.id===selected?.id :
    !note.media.some(ref=>ref.id===a.id && ref.field?.startsWith("sense-image:"))));
  const f=fieldsForMeaning(note,specific);
  if(specific)f.image=selected ? '<img src="'+selected.id+'">' : "";
  const result = buildPresentationCore({ id: card.id, version: card.version, template_ord: card.ord },
    personalPresentationNote(f, note.note_type, note.version, path, study), assets);
  if (!isPresentation(result)) throw Error("INVALID_LOCAL_PRESENTATION");
  if (!meanings) return result;
  const context = result.back.blocks.find(b=>b.role==="context");
  // Both visible sides share the same example. The typing question below
  // still receives just the masked text, never the completed sentence.
  const target = localTyping(f);
  if (context) context.nodes = markExample(context.nodes, target.promptHtml, target.answer);
  if (result.template_key==="english_recognition") {
    if (context) result.front.blocks.push(context);
    if (meanings.units.length) {
      // Only assets already resolved through the note are eligible to play.
      const playable = new Map<string, AssetNode>();
      for (const asset of assets) {
        if (asset.kind === "audio" && note.media.some(m => m.id === asset.id && m.kind === "audio"))
          playable.set(asset.id, { type:"audio", label:"word", asset_id:asset.id, mime_type:asset.mime_type });
      }
      // Leave older unillustrated translations grouped by pronunciation.
      // Group each illustrated example with its own translation and picture.
      const plainUnits:Sense[]=[];
      meanings.units.forEach((unit,i)=>{
        const ref=meaningImage(note,i);
        const art=ref && all.find(a=>a.id===ref.id && a.kind==="image");
        if(!art){plainUnits.push(unit);return;}
        const reading=readingFor(note,unit);
        const alternate=reading && reading.ipa!==note.fields.transcription ? reading : undefined;
        result.back.blocks.push({role:"translation",nodes:[{type:"text",text:unit.ru+(alternate?"  "+alternate.ipa:"")}]});
        const audio=alternate && playable.get(alternate.asset_id);
        if(audio)result.back.blocks.push({role:"pronunciation",nodes:[audio]});
        const example=localTyping(fieldsForMeaning(note,unit));
        result.back.blocks.push({role:"context",nodes:markExample([{type:"text",text:plain(unit.example)}],example.promptHtml,example.answer)},
          {role:"image",nodes:[{type:"image",asset_id:art.id,mime_type:art.mime_type,ai_generated:!!art.ai_generated}]});
      });
      appendMeaningReadings(result.back, note, plainUnits, playable);
    }
  } else if(result.template_key==="english_typing") {
    const {answer,promptHtml}=target;
    const images=result.front.blocks.filter(b=>b.role==="image");
    // Some legacy manual notes had only an example. They must remain
    // editable without displaying the answer or interrupting the queue.
    const clue=typingClue(answer, plain(f.meaning_ru));
    result.front.blocks=clue ? [{role:"prompt",nodes:[{type:"text",text:clue}]}] : [];
    if (!clue && !promptHtml) result.front.blocks.push({role:"prompt",nodes:[{type:"text",text:"[…]"}]});
    if(promptHtml) result.front.blocks.push({role:"context",nodes:[{type:"text",text:promptHtml}]});
    result.front.blocks.push(...images);
    result.typing={answer};
  }
  if (!isPresentation(result)) throw Error("INVALID_LOCAL_PRESENTATION");
  return result;
}
