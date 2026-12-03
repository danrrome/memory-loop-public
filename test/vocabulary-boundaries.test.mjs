import test from 'node:test';
import assert from 'node:assert/strict';
import { expressionBoundaryError, validateLearningFields } from '../src/vocabulary-quality.mjs';

test('теряются части конструкции в заголовке или выделении для ввода', () => {
  for (const [word, sentence] of [
    ['treading','Soldiers <b>treading</b> heavily in your footsteps.'],
    ["tread in someone's footsteps",'Soldiers <b>treading</b> heavily in your footsteps.'],
    ['cope','I <b>cope</b> with pressure.'], ['rely','We <b>rely</b> on each other.'],
    ['look','I <b>look</b> forward to meeting you.'], ['opt','We <b>opt</b> for tea.'],
    ['opt out','We <b>opt out</b> of the scheme.'], ['opt for','We <b>opt</b> to leave.'],
  ]) assert.match(expressionBoundaryError(word, sentence), /полную конструкцию/, word);
});

test('полные конструкции и свободные употребления проходят', () => {
  for (const [word, sentence] of [
    ["tread in someone's footsteps",'Soldiers <b>treading</b> heavily <b>in your footsteps</b>.'],
    ['tread','I <b>tread</b> carefully.'], ['tread','I <b>tread</b> on a path.'],
    ['cope with','I <b>cope with</b> pressure.'], ['rely on','We <b>rely on</b> each other.'],
    ['look forward to','I <b>look forward to</b> meeting you.'],
    ['opt to','We <b>opt to</b> leave.'], ['opt for','We <b>opt for</b> tea.'],
    ['opt out of','We <b>opt out of</b> the scheme.'],
    ['look','I <b>look</b> at her.'], ['footsteps','I hear <b>footsteps</b>.'],
    ['heavily','Soldiers treading <b>heavily</b> in your footsteps.'],
    ['tread','The <b>tread</b> on these tyres is worn.'],
  ]) assert.equal(expressionBoundaryError(word, sentence), '', word);
});

test('проверка готовых полей запрещает русское название ответа', () => {
  const note={word:'paradox',meaning_en:'A seemingly impossible situation that is true.',meaning_ru:'Парадокс.',transcription:'/ˈpærədɒks/',sentence:'It is a <b>paradox</b>.',extra:'Описание значения.',hint_en:'A situation in which apparently incompatible facts are both true.'};
  assert.throws(()=>validateLearningFields(note), /Русская подсказка/);
  assert.doesNotThrow(()=>validateLearningFields({...note,meaning_ru:'Кажущиеся несовместимыми факты одновременно верны.'}));
});

test('артикль и вспомогательный глагол не становятся частью ответа',async()=>{
  const {highlightedTargetError}=await import('../src/vocabulary-quality.mjs');
  for(const [word,sentence]of [['umbrella','Take <b>an umbrella</b>.'],['glow','It <b>is glowing</b>.']])assert.match(highlightedTargetError(word,sentence),/Для одного слова/);
  for(const [word,sentence]of [['umbrella','Take an <b>umbrella</b>.'],['glow','It is <b>glowing</b>.'],['the finest','It is <b>the finest</b>.']])assert.equal(highlightedTargetError(word,sentence),'');
});

test('полные термины и разделённые компоненты не теряются в заголовке',()=>{
  for(const [word,sentence]of [
    ['collateral','That is <b>collateral</b> damage.'],['parlor','It is a <b>parlor</b> trick.'],
    ['hinge','We <b>hinge</b> our hopes on a decision.'],['surface','Hidden costs come to the <b>surface</b>.'],
  ])assert.match(expressionBoundaryError(word,sentence),/полную конструкцию/);
  for(const [word,sentence]of [
    ['collateral damage','That is <b>collateral damage</b>.'],['parlor trick','It is a <b>parlor trick</b>.'],
    ['hinge on','We <b>hinge</b> our hopes <b>on</b> a decision.'],['come to the surface','Hidden costs <b>come to the surface</b>.'],
    ['hinge','The <b>hinge</b> is on the door.'],['parlor','We sit in the <b>parlor</b>.'],['surface','The <b>surface</b> is smooth.'],
  ])assert.equal(expressionBoundaryError(word,sentence),'');
});

test('форма ответа выводится из выделений, цитата сохраняет промежуточный объект',async()=>{
  const {deriveContextSpans}=await import('../src/vocabulary-quality.mjs');
  assert.deepEqual(deriveContextSpans('We <b>hinge</b> our hopes <b>on</b> it.'),{surface_form:'hinge on',subtitle_target:'hinge our hopes on'});
  assert.deepEqual(deriveContextSpans('<b>treading</b> heavily <b>in your footsteps</b>'),{surface_form:'treading in your footsteps',subtitle_target:'treading heavily in your footsteps'});
  assert.deepEqual(deriveContextSpans('No target.'),{surface_form:'',subtitle_target:''});
});

test('короткий исходный контекст не выдаётся за доказательство выбранного значения',async()=>{
 const {requiredContextError}=await import('../src/vocabulary-quality.mjs');
 assert.match(requiredContextError({word:'wade in',sentence:'She waded in.'}),/соседние реплики/);
 assert.match(requiredContextError({word:'bellmen',sentence:'The bellmen told me the news.'}),/более полный текст/);
 for(const c of [{word:'wade in',sentence:'She waded in the river.'},{word:'wade in',sentence:'She waded in during the debate.'},{word:'bellmen',sentence:'The hotel bellmen take the luggage.'},{word:'bellmen',sentence:'The town bellmen announce the news.'},{word:'wade in'}])assert.equal(requiredContextError(c),'');
});

test('водное растение сохраняет название целиком, обычный цветок не расширяется',()=>{
 assert.match(expressionBoundaryError('hyacinth','The water <b>hyacinth</b> floats.'),/полную конструкцию/);
 assert.match(expressionBoundaryError('water hyacinth','The water <b>hyacinth</b> floats.'),/полную конструкцию/);
 assert.equal(expressionBoundaryError('water hyacinth','The <b>water hyacinth</b> floats.'),'');
 assert.equal(expressionBoundaryError('hyacinth','The <b>hyacinth</b> grows in the garden.'),'');
});
