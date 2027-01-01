import { emptyDraft } from "../notes/draft";
import { preparePersonalSuggestion } from "./ai-assistant";
import type { PersonalSuggestion } from "./ai-types";
import { personalQuality } from "./ai-quality";
import { generatePersonalIllustration, type PersonalIllustration } from "./image-generation";
import { speakHeadword } from "./cloud-pronunciation";
import type { PersonalProviderOptions } from "./openai-transport";
import { localTyping, plain } from "./presentation";
import { reservedPath } from "./active-cards";

export type CardMode = "recognition" | "typing" | "both";
export type CardInput = { deckId: string; mode: CardMode; word: string; style: string };
export type CreationStage = "text" | "voice" | "media" | "picture" | "review" | "save";
export type Creation = {
  input: CardInput; id: string; audioId: string; imageId: string;
  suggestion?: PersonalSuggestion; audio?: Uint8Array; image?: PersonalIllustration;
};
export type ReadyCard = Required<Creation>;

export function canIllustrate(path: string) {
  return !!path && !reservedPath(path) && !path.split("::").some(part => part.trim().toLowerCase() === "movies");
}

// Keep completed work in this screen only. A different word or destination
// starts afresh. A change of type needs no new paid content.
export function startCreation(input: CardInput, uuid: () => string, previous?: Creation): Creation {
  if (!input.word.trim() || input.word.length > 200 || !input.style.trim() || input.style.length > 4000 ||
      !["recognition","typing","both"].includes(input.mode) || !/^[1-9]\d*$/.test(input.deckId)) throw Error("INVALID_REQUEST");
  if (previous && previous.input.deckId === input.deckId && previous.input.word === input.word) {
    if (previous.input.style === input.style) return { ...previous, input };
    return { ...previous, input, image: undefined, imageId: uuid(), id: uuid() };
  }
  return { input, id: uuid(), audioId: uuid(), imageId: uuid() };
}

export function checkStudyText(suggestion: PersonalSuggestion) {
  const fields = suggestion.canonical;
  personalQuality.assertReviewedVocabulary(fields);
  const { answer, promptHtml } = localTyping(fields);
  if (!answer || !promptHtml || !plain(fields.transcription).trim() ||
      !plain(fields.meaning_ru).trim() || !plain(fields.meaning_en).trim() ||
      !plain(fields.hint_en).trim() || !plain(fields.extra).trim()) throw Error("STUDY_TEXT_INVALID");
}

// Only this function receives provider credentials. Nothing returned or
// kept for retry contains the provider, request headers or abort signal.
export async function prepareCreation(job: Creation, provider: PersonalProviderOptions,
  progress: (stage: CreationStage) => void): Promise<ReadyCard> {
  const active = () => { if (provider.signal?.aborted) throw Error("CANCELLED"); };
  active();
  let scene: {plan?: import("../../../../src/vocabulary-image-core.mjs").ImagePlan; error?: unknown} = {};
  if (!job.suggestion) {
    progress("text");
    const suggestion = await preparePersonalSuggestion({ id: job.id, deck_id: job.input.deckId,
      draft: { ...emptyDraft(), word: job.input.word }, studyExample: true, illustrationStyle: job.input.style,
      onScene: result => { scene = result; } }, provider);
    checkStudyText(suggestion);
    job.suggestion = suggestion;
  }
  const fields = job.suggestion.canonical;
  const mark = provider.onCompleted;
  // Completed parts are reused when the form retries a failed request.
  mark?.("memory_loop_target_context");
  mark?.("memory_loop_independent_review");
  if (scene.plan || job.image) { mark?.("vocabulary_style_reference"); mark?.("vocabulary_image_plan_review"); }
  if (job.audio) mark?.("speech");
  if (job.image) { mark?.("render"); mark?.("inspected"); }
  active();
  if (scene.error) {
    progress("picture");
    if (scene.error instanceof Error && scene.error.message === "PERSONAL_IMAGE_REVIEW_FAILED")
      throw Error("PERSONAL_IMAGE_PLAN_FAILED");
    throw scene.error;
  }
  // Independent media may be prepared together only after approval.
  // Join both tasks before unlocking retry so a late reply cannot trigger
  // a duplicate purchase. Stop the sibling on a provider credit error.
  const group = new AbortController();
  const cancel = () => group.abort();
  provider.signal?.addEventListener("abort", cancel);
  const options = { ...provider, signal:group.signal };
  const guard = (error: unknown) => {
    if (error instanceof Error && ["insufficient_quota","billing_hard_limit_reached","credits_exhausted"].includes(error.message)) cancel();
    throw error;
  };
  try {
    if (!job.audio || !job.image) progress(!job.image && !job.audio ? "media" : !job.image ? "picture" : "voice");
    const [speech, art] = await Promise.allSettled([
      job.audio ? undefined : speakHeadword(plain(fields.word),plain(fields.transcription),options,undefined,{
        // A spelling by itself cannot distinguish the metal from the verb "lead".
        partOfSpeech: personalQuality.assertReviewedVocabulary(fields).grammar?.part_of_speech || "",
        sentence:plain(fields.sentence), definition:plain(fields.meaning_en), translation:plain(fields.meaning_ru),
      })
        .then(bytes=>{ job.audio=bytes; mark?.("speech"); }).catch(guard),
      job.image ? undefined : generatePersonalIllustration(fields,job.input.style,options,()=>{ mark?.("render"); progress("review"); },scene)
        .then(picture=>{ job.image=picture; mark?.("inspected"); if (!job.audio) progress("voice"); }).catch(guard),
    ]);
    if (speech.status === "rejected" && speech.reason?.message !== "CANCELLED") { progress("voice"); throw speech.reason; }
    if (art.status === "rejected") { progress("picture"); throw art.reason; }
    if (speech.status === "rejected") throw speech.reason;
  } finally { provider.signal?.removeEventListener("abort",cancel); }
  if (!job.image || !job.audio) throw Error("INVALID_MEDIA");
  active();
  return { ...job, suggestion: job.suggestion, audio: job.audio, image: job.image };
}
