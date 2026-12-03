import test from 'node:test';
import assert from 'node:assert/strict';
import { referencePartOfSpeech, validateEvaluationGrade, gradeVocabularyCandidate, REFERENCE_CHECKS } from '../src/vocabulary-evaluation.mjs';

test('метка разговорного выражения не задаёт ложную часть речи',()=>{
  for (const label of ['expression','informal expression','phrase','']) assert.equal(referencePartOfSpeech(label),null);
  assert.equal(referencePartOfSpeech('verb phrase'),'verb');
  assert.equal(referencePartOfSpeech('plural noun'),'noun');
  assert.equal(referencePartOfSpeech('prepositional phrase'),'preposition');
});

test('неполный ответ оценщика не считается завершённой оценкой',()=>{
  const complete={...Object.fromEntries(REFERENCE_CHECKS.map(key=>[key,true])),reason_ru:'Смысл и форма совпадают.'};
  assert.equal(validateEvaluationGrade(complete),complete);
  for(const field of REFERENCE_CHECKS){const invalid={...complete};delete invalid[field];assert.throws(()=>validateEvaluationGrade(invalid),/Неполная эталонная/);}
  assert.throws(()=>validateEvaluationGrade({...complete,clues_answer_free:'true'}),/Неполная эталонная/);
});

test('оценщик получает текстовый эталон и не превращает register в часть речи',async()=>{
  const fixture={input_word:'lay low',input_sentence:'We lay low.',expected_word:'lay low',expected_en:'Stay out of sight.',expected_ru:'Не привлекать внимания.',expected_pos:'informal expression'};
  let sent;
  const client={responses:{create:async request=>{sent=request;return{status:'completed',output_text:JSON.stringify({...Object.fromEntries(REFERENCE_CHECKS.map(key=>[key,true])),reason_ru:'Глагольное выражение.'})};}}};
  const result=await gradeVocabularyCandidate({client,model:'gpt-test',fixture,candidate:{word:'lay low',grammar:{part_of_speech:'verb'}}});
  assert.ok(result.part_of_speech_match);assert.equal(JSON.parse(sent.input).reference.part_of_speech,null);assert.equal(sent.store,false);
  assert.deepEqual(sent.text.format.schema.required,[...REFERENCE_CHECKS,'reason_ru']);
});

test('усечённая оценка не принимается как полный результат',async()=>{
  const client={responses:{create:async()=>({status:'incomplete',output_text:'{}'})}};
  await assert.rejects(gradeVocabularyCandidate({client,model:'test',fixture:{},candidate:{}}),/Incomplete evaluation/);
});

test('запрос контекста засчитывается только как явно ожидаемый результат',async()=>{
  const {classifyEvaluationError}=await import('../src/vocabulary-evaluation.mjs');
  const expected={expected_outcome:'needs_context'};
  assert.deepEqual(classifyEvaluationError(expected,{code:'VOCABULARY_CONTEXT_REQUIRED'}),{outcome:'needs_context',passed:true});
  assert.deepEqual(classifyEvaluationError({}, {code:'VOCABULARY_CONTEXT_REQUIRED'}),{outcome:'needs_context',passed:false});
  for(const code of ['VOCABULARY_PROVIDER_CREDITS','VOCABULARY_QUALITY_REJECTED','ETIMEDOUT'])assert.equal(classifyEvaluationError(expected,{code}).passed,false);
});

test('неизвестная старая метка не превращается в выдуманную часть речи',()=>{
  assert.equal(referencePartOfSpeech('unclassified label'),null);
});

test('допустимые варианты единицы передаются как целые согласованные эталоны',async()=>{
 let sent;
 const client={responses:{create:async request=>{sent=request;return{status:'completed',output_text:JSON.stringify({...Object.fromEntries(REFERENCE_CHECKS.map(key=>[key,true])),reason_ru:'Совпадает допустимое выражение.'})};}}};
 await gradeVocabularyCandidate({client,model:'test',fixture:{input_word:'confines',expected_word:'confines',expected_en:'Limits.',expected_ru:'Пределы.',expected_pos:'noun',accepted_variants:[{word:'within the confines of',meaning_en:'Inside the limits of something.',meaning_ru:'В пределах.',part_of_speech:'prepositional phrase'}]},candidate:{word:'within the confines of'}});
 assert.deepEqual(JSON.parse(sent.input).reference.accepted_variants,[{word:'within the confines of',meaning_en:'Inside the limits of something.',meaning_ru:'В пределах.',part_of_speech:'preposition'}]);
});
