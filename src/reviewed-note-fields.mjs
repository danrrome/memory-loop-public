import { subtitleContextOf } from "./subtitle-context.mjs";
import { plainTypingText } from "./typing-card-core.mjs";

// Convert only independently reviewed output; the caller supplies the same
// fingerprint validator used by its runtime, never a client approval flag.
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
export function safeLearningSentence(value){
  return String(value||'').split(/(<\/?b>|<br\s*\/?>)/gi).map(part=>/^<\/?b>$|^<br\s*\/?>$/i.test(part)?part:escape(plainTypingText('X'+part+'X').slice(1,-1))).join('');
}
export function reviewedNoteFields(enrichment,original={},assertReviewedVocabulary){
  let custom={};try{custom=JSON.parse(original.fields_json||'{}');}catch{}
  if(!custom||Array.isArray(custom))custom={};
  const fields={...original,word:escape(plainTypingText(enrichment.word)),meaning_en:escape(plainTypingText(enrichment.meaning_en)),meaning_ru:escape(plainTypingText(enrichment.meaning_ru)),transcription:escape(plainTypingText(enrichment.transcription)),sentence:safeLearningSentence(enrichment.sentence),extra:enrichment.extra,synonyms:escape(plainTypingText(enrichment.synonyms)),hint_en:escape(plainTypingText(enrichment.hint_en))};
  fields.fields_json=JSON.stringify({...custom,HintEN:enrichment.hint_en,PartOfSpeech:enrichment.grammar?.part_of_speech,LearningAnalysis:enrichment.grammar,SentenceOrigin:enrichment.sentence_origin,QualityReview:enrichment.quality_review,SubtitleContext:subtitleContextOf(enrichment)});
  assertReviewedVocabulary(fields);
  return fields;
}
