import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { createVocabularyQuality } from "../../../../src/vocabulary-quality-core.mjs";
import { createPersonalOpenAIClient } from "./openai-transport";
import { DEFAULT_VOCABULARY_MODEL } from "../../../../src/vocabulary-model.mjs";

// Identical SHA-256 bytes and QualityReview version on Node and Android.
// The validator itself never needs a key; only explicit generation supplies it.
export const personalQuality = createVocabularyQuality({
  createClient: createPersonalOpenAIClient,
  sha256: text => bytesToHex(sha256(utf8ToBytes(text))),
  reviewModel: () => DEFAULT_VOCABULARY_MODEL,
});
