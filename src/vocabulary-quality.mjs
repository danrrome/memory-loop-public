import OpenAI from "openai";
import { createHash } from "node:crypto";
import { createVocabularyQuality } from "./vocabulary-quality-core.mjs";
import { DEFAULT_VOCABULARY_MODEL } from "./vocabulary-model.mjs";

const quality = createVocabularyQuality({
  createClient: options => new OpenAI({...options, apiKey: options.apiKey || process.env.OPENAI_API_KEY, maxRetries: 0}),
  sha256: text => createHash("sha256").update(text).digest("hex"),
  reviewModel: () => process.env.OPENAI_REVIEW_MODEL || process.env.OPENAI_MODEL || DEFAULT_VOCABULARY_MODEL,
});
export const { QUALITY_VERSION, PARTS_OF_SPEECH, INPUT_KINDS, REVIEW_CHECKS, GRAMMAR_PROPERTIES, normalizePartOfSpeech, compatibleDictionarySense, grammarOf, highlightedTargetError, deriveContextSpans, requiredContextError, grammarError, expressionBoundaryError, qualityFingerprint, validateLearningFields, isCreditExhausted, qualityError, validateReviewResult, reviewVocabularyCandidate, stampReviewedCandidate, assertReviewedVocabulary } = quality;
