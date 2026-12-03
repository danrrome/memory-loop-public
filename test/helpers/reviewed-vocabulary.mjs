import { stampReviewedCandidate } from '../../src/vocabulary-quality.mjs';
// Synthetic approval fixture for database tests, never an API implementation.
export function reviewedFixture(fields){
  const result={word:fields.word,meaning_en:'A useful description of the intended meaning.',meaning_ru:'Учебное значение.',transcription:'/test/',sentence:`A <b>${fields.word}</b> example.`,extra:'<p>Пояснение значения в примере.</p>',synonyms:'',...fields};
  const custom=JSON.parse(result.fields_json||'{}');result.hint_en=custom.HintEN||'A useful description of the intended meaning.';
  result.grammar={input_kind:'word',lemma:result.word,surface_form:result.word,part_of_speech:'noun',construction:result.word};
  custom.HintEN=result.hint_en;custom.QualityReview=stampReviewedCandidate(result,{model:'test-only',attempts:1});result.fields_json=JSON.stringify(custom);return result;
}
