import { createVocabularyPipeline } from "../../../../src/ai-core.mjs";
import { DEFAULT_VOCABULARY_MODEL } from "../../../../src/vocabulary-model.mjs";
import { reviewedNoteFields } from "../../../../src/reviewed-note-fields.mjs";
import { plainTypingText } from "../../../../src/typing-card-core.mjs";
import { englishEditable, type Draft } from "../notes/draft";
import { personalQuality } from "./ai-quality";
import { createPersonalOpenAIClient, type PersonalProviderOptions } from "./openai-transport";
import type { PersonalSuggestion } from "./ai-types";

/** The form never manufactures an approval flag. Its result comes from the
 * exact shared pipeline, the independent reviewer and reviewedNoteFields. */
export async function preparePersonalSuggestion(input: {
  id: string; deck_id: string; draft: Draft; asset_id?: string;
  imageDataUrl?: string; studyExample?: boolean; illustrationStyle?: string;
  onScene?: (result: {plan?: import("../../../../src/vocabulary-image-core.mjs").ImagePlan; error?: unknown}) => void;
}, provider: PersonalProviderOptions): Promise<PersonalSuggestion> {
  const pipeline = createVocabularyPipeline({
    createClient: createPersonalOpenAIClient, quality: personalQuality, studyExample: input.studyExample,
    illustrationStyle: input.illustrationStyle, onScene: input.onScene,
    // The optional server WordNet SQLite is not available on this device.
    // The same pipeline still reads Wiktionary and labels generated senses.
    lookupOpenEnglishWordNet: () => [], oewnIsAvailable: () => false,
    isConfigured: () => Boolean(provider.apiKey), model: DEFAULT_VOCABULARY_MODEL,
  });
  const candidate = await pipeline.enrichVocabularyNote({
    word: input.draft.word, sentence: input.draft.sentence || "", source: input.draft.source || "",
    imageDataUrl: input.imageDataUrl || "", useAi: true, requireComplete: true,
    aiClientOptions: provider,
  });
  if (provider.signal?.aborted) throw Error("CANCELLED");
  const canonical = reviewedNoteFields(candidate, { source: input.draft.source || "" }, personalQuality.assertReviewedVocabulary);
  const fields = Object.fromEntries(englishEditable.map(key => [key,
    key === "source" ? input.draft.source || ""
      : plainTypingText(key === "HintEN" ? candidate.hint_en : canonical[key] || "")])) as Draft;
  return { id: input.id, deck_id: input.deck_id, asset_id: input.asset_id || null, fields, canonical };
}

export function personalAiError(error: unknown): string {
  const e = error as { code?: string; message?: string };
  const code = e?.code || e?.message || "";
  if (["VOCABULARY_CONTEXT_REQUIRED", "VOCABULARY_QUALITY_REJECTED"].includes(code)) return String(e.message).slice(0, 1000);
  return ({ PERSONAL_KEY_REQUIRED: "personal_ai_key_required", PERSONAL_KEY_REJECTED: "personal_ai_key_rejected",
    PERSONAL_KEY_FORMAT: "personal_ai_key_format", VOCABULARY_PROVIDER_CREDITS: "personal_ai_credits",
    insufficient_quota: "personal_ai_credits", billing_hard_limit_reached: "personal_ai_credits", credits_exhausted: "personal_ai_credits", RATE_LIMITED: "personal_ai_rate_limited",
    PERSONAL_PROVIDER_TIMEOUT: "personal_ai_timeout", CANCELLED: "personal_ai_cancelled",
  } as Record<string, string>)[code] || "personal_ai_failed";
}

export function imageDataUrl(bytes: Uint8Array, mime: string) {
  if (!/^image\/(png|jpeg|webp)$/.test(mime) || bytes.length > 8 * 1024 * 1024) throw Error("PERSONAL_IMAGE_UNSUPPORTED");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const chunks: string[] = [];
  for (let start = 0; start < bytes.length; start += 12_288) {
    let result = "";
    for (let i = start; i < Math.min(start + 12_288, bytes.length); i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      result += alphabet[n >>> 18] + alphabet[(n >>> 12) & 63]
        + (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : "=") + (i + 2 < bytes.length ? alphabet[n & 63] : "=");
    }
    chunks.push(result);
  }
  return "data:" + mime + ";base64," + chunks.join("");
}
