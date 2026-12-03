import OpenAI from "openai";
import * as quality from "./vocabulary-quality.mjs";
import { lookupOpenEnglishWordNet, oewnIsAvailable as dictionaryAvailable } from "./oewn.mjs";
import { createVocabularyPipeline } from "./ai-core.mjs";
import { DEFAULT_VOCABULARY_MODEL } from "./vocabulary-model.mjs";

// Keep server configuration and credentials outside the portable pipeline.
const pipeline = createVocabularyPipeline({
  createClient: options => new OpenAI({...options, apiKey: options.apiKey || process.env.OPENAI_API_KEY, maxRetries: 0}),
  quality, lookupOpenEnglishWordNet, oewnIsAvailable: dictionaryAvailable,
  isConfigured: () => Boolean(process.env.OPENAI_API_KEY),
  model: process.env.OPENAI_MODEL || DEFAULT_VOCABULARY_MODEL,
});
export const { aiIsConfigured, configuredModel, enrichVocabularyNote, validateDecision, learningTargetInSentence, buildUsageEvidence, normalizeLearningSentence, oewnIsAvailable } = pipeline;
