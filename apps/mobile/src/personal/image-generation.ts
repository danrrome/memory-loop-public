import { planVocabularyImage, vocabularyImageRequest, reviewVocabularyImage, type ImageReview } from "../../../../src/vocabulary-image-core.mjs";
import { createPersonalOpenAIClient, type PersonalProviderOptions } from "./openai-transport";
import { imageDataUrl } from "./ai-assistant";

export type PersonalIllustration = { bytes: Uint8Array; model: string; style: string; review: ImageReview; sources?: string[] };
/** Decode only bounded PNG data, not remote URLs or arbitrary provider text. */
export function decodeIllustration(encoded: string): Uint8Array {
  if (!encoded || encoded.length > 12 * 1024 * 1024 || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    throw Error("PERSONAL_IMAGE_INVALID");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const length = encoded.length / 4 * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  const bytes = new Uint8Array(length);
  for (let i = 0, at = 0; i < encoded.length; i += 4) {
    const n = (alphabet.indexOf(encoded[i]) << 18) | (alphabet.indexOf(encoded[i + 1]) << 12)
      | (Math.max(0, alphabet.indexOf(encoded[i + 2])) << 6) | Math.max(0, alphabet.indexOf(encoded[i + 3]));
    for (const shift of [16, 8, 0]) if (at < length) bytes[at++] = (n >>> shift) & 255;
  }
  assertIllustration(bytes);
  return bytes;
}
export function assertIllustration(bytes: Uint8Array) {
  if (bytes.length < 24 || bytes.length > 8 * 1024 * 1024 ||
      ![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v) ||
      ![73,72,68,82].every((v,i)=>bytes[12+i]===v)) throw Error("PERSONAL_IMAGE_INVALID");
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!data.getUint32(16) || !data.getUint32(20) || data.getUint32(16) > 4096 || data.getUint32(20) > 4096)
    throw Error("PERSONAL_IMAGE_INVALID");
}
export async function generatePersonalIllustration(fields: Record<string,string>, style: string,
  provider: PersonalProviderOptions, onReview?: () => void): Promise<PersonalIllustration> {
  const client = createPersonalOpenAIClient(provider);
  // Select and independently review the subject before purchasing a render.
  // The same portable planner is used by Service; credentials stay on-device.
  const plan = await planVocabularyImage(client, fields, style, provider.signal);
  const request = vocabularyImageRequest(fields, style, plan);
  const response = await client.images.generate(request);
  const bytes = decodeIllustration(response.data[0].b64_json);
  if (provider.signal?.aborted) throw Error("CANCELLED");
  onReview?.();
  const review = await reviewVocabularyImage(client, fields, style.trim(), imageDataUrl(bytes, "image/png"), provider.signal, undefined, plan);
  if (provider.signal?.aborted) throw Error("CANCELLED");
  return { bytes, model: request.model, style: style.trim(), review, sources: plan.source_urls };
}
