import { checkWebP, fitImage } from "./image-limit";
import { imageDataUrl } from "./ai-assistant";
import { decodeBytes } from "./decode-bytes";
import { planVocabularyImage, vocabularyImageRequest, reviewVocabularyImage, type ImageReview, type ImagePlan } from "../../../../src/vocabulary-image-core.mjs";
import { createPersonalOpenAIClient, type PersonalProviderOptions } from "./openai-transport";
import type { MessageKey } from "../locales/messages";

// The image panel opens only after the note has been saved. Errors here
// must never imply that the user needs to create that note a second time.
export function imageErrorMessage(error: unknown): MessageKey {
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "PERSONAL_KEY_REQUIRED": return "personal_ai_key_required";
    case "PERSONAL_KEY_FORMAT": return "personal_ai_key_format";
    case "PERSONAL_KEY_REJECTED": return "personal_ai_key_rejected";
    case "PERSONAL_IMAGE_MODEL_UNAVAILABLE": return "personal_image_model_unavailable";
    case "PERSONAL_IMAGE_PLAN_FAILED": return "personal_image_plan_failed";
    case "PERSONAL_IMAGE_REVIEW_FAILED": return "personal_image_review_failed";
    case "PERSONAL_IMAGE_INPUT_REQUIRED": return "personal_image_input_required";
    case "PERSONAL_PROVIDER_TIMEOUT": return "personal_image_timeout";
    case "RATE_LIMITED": return "personal_ai_rate_limited";
    case "CANCELLED": return "personal_ai_cancelled";
    case "insufficient_quota":
    case "billing_hard_limit_reached":
    case "credits_exhausted": return "personal_image_credits";
    default: return "personal_image_failed";
  }
}

export function imageRequirement(meaning: string | undefined, style: string): MessageKey | null {
  if (!meaning?.trim()) return "personal_image_definition_missing";
  if (!style.trim()) return "personal_image_style_missing";
  return null;
}

export type PersonalIllustration = { mime?: "image/png" | "image/jpeg" | "image/webp"; bytes: Uint8Array; model: string; style: string; review: ImageReview; sources?: string[] };
// The automatic form requests a small JPEG so an image is uploaded for
// review and downloaded only once at phone scale. Accept one frame with
// bounded dimensions and a scan, not an arbitrary file with a JPEG suffix.
function checkCardJpeg(bytes: Uint8Array) {
  if (bytes.length < 32 || bytes.length > 8 * 1024 * 1024 || bytes[0] !== 255 || bytes[1] !== 216 ||
      bytes[bytes.length-2] !== 255 || bytes[bytes.length-1] !== 217) throw Error("PERSONAL_IMAGE_INVALID");
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let frame = false;
  for (let i = 2; i + 4 < bytes.length;) {
    if (bytes[i++] !== 255) break;
    while (bytes[i] === 255) i++;
    const kind = bytes[i++];
    if (i + 2 > bytes.length) break;
    const n = view.getUint16(i);
    if (n < 2 || i + n >= bytes.length - 2) break;
    if (kind === 192 || kind === 194) {
      if (frame || n < 11 || view.getUint16(i+3) !== 816 || view.getUint16(i+5) !== 816) break;
      frame = true;
    }
    if (kind === 218 && frame && n >= 8) return;
    i += n;
  }
  throw Error("PERSONAL_IMAGE_INVALID");
}
export function decodeIllustration(encoded: string, mime = "image/png"): Uint8Array {
  const bytes = decodeBytes(encoded, 12 * 1024 * 1024, "PERSONAL_IMAGE_INVALID");
  assertIllustration(bytes,mime);
  return bytes;
}
export function assertIllustration(bytes: Uint8Array, mime = "image/png") {
  if (mime === "image/webp") return checkWebP(bytes);
  if (mime === "image/jpeg") return checkCardJpeg(bytes);
  if (mime !== "image/png") throw Error("PERSONAL_IMAGE_INVALID");
  if (bytes.length < 24 || bytes.length > 8 * 1024 * 1024 ||
      ![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v) ||
      ![73,72,68,82].every((v,i)=>bytes[12+i]===v)) throw Error("PERSONAL_IMAGE_INVALID");
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!data.getUint32(16) || !data.getUint32(20) || data.getUint32(16) > 4096 || data.getUint32(20) > 4096)
    throw Error("PERSONAL_IMAGE_INVALID");
}
export async function generatePersonalIllustration(fields: Record<string,string>, style: string,
  provider: PersonalProviderOptions, onReview?: () => void, card?: { plan?: ImagePlan }): Promise<PersonalIllustration> {
  const client = createPersonalOpenAIClient(provider);
  // Select and independently review the subject before purchasing a render.
  // The same portable planner is used by Service; credentials stay on-device.
  const plan = card?.plan || await planVocabularyImage(client, fields, style, provider.signal).catch((error: unknown) => {
    // The planner can decline a scene before any image was requested.
    // Preserve network, cancellation and billing errors unchanged.
    if (error instanceof Error && error.message === "PERSONAL_IMAGE_REVIEW_FAILED") {
      throw new Error("PERSONAL_IMAGE_PLAN_FAILED");
    }
    throw error;
  });
  // Creation and replacement both ask for one compact image up front.
  // The same bytes used in the final visual review enter the collection.
  const request = vocabularyImageRequest(fields, style, plan, true);
  const response = await client.images.generate(request);
  const original = decodeIllustration(response.data[0].b64_json, "image/webp");
  const {bytes,mime} = await fitImage(original,"image/webp");
  if (provider.signal?.aborted) throw Error("CANCELLED");
  onReview?.();
  const review = await reviewVocabularyImage(client, fields, style.trim(), imageDataUrl(bytes,mime), provider.signal, undefined, plan);
  if (provider.signal?.aborted) throw Error("CANCELLED");
  return { bytes, mime, model: request.model, style: style.trim(), review, sources: plan.source_urls };
}
