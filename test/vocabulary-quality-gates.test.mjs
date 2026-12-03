import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stampReviewedCandidate, assertReviewedVocabulary, compatibleDictionarySense, grammarError, qualityError } from '../src/vocabulary-quality.mjs';
import { reviewedNoteFields, prepareEnglishImportPayload } from '../src/english-import-quality.mjs';
import { reviewedFixture } from './helpers/reviewed-vocabulary.mjs';
const temporary=mkdtempSync(join(tmpdir(),'quality-gates-'));process.env.SRS_DATA_DIR=temporary;const database=await import('../src/database.mjs?quality-gates');
test.after(()=>{database.db.close();rmSync(temporary,{recursive:true,force:true});});
function candidate(word='bid'){
 const c={word,meaning_en:'An attempt to achieve something.',meaning_ru:'Попытка.',sentence:`She makes a <b>${word}</b>.`,extra:'<section>Значение в данном контексте.</section>',synonyms:'',transcription:'/test/',hint_en:'An attempt to achieve a desired result.',sentence_origin:'provided',grammar:{input_kind:'dialogue',lemma:word,surface_form:word,part_of_speech:'noun',construction:word}};c.quality_review=stampReviewedCandidate(c,{model:'test',attempts:1});return c;
}
const templates={css:'',templates:[0,1,2].map(ord=>({ord,name:'T'+ord,front:'{{Word}}',back:'{{MeaningRU}}'}))};
const dump=()=>Object.fromEntries(['notes','cards','decks','templates','review_log','statistics_events','typing_review_receipts'].map(t=>[t,database.db.prepare('SELECT * FROM '+t).all()]));

test('dictionary candidates follow the grammatical role rather than a homonym',()=>{
 assert.equal(compatibleDictionarySense({partOfSpeech:'v'},'noun'),false);
 assert.equal(compatibleDictionarySense({partOfSpeech:'plural noun'},'noun'),true);
 assert.equal(compatibleDictionarySense({partOfSpeech:'s'},'adjective'),true);
 assert.equal(grammarError({...candidate().grammar,resolved_word:'bid',sentence:'She makes a <b>bid</b>.'}), '');
 assert.match(grammarError({...candidate().grammar,surface_form:'bidding',sentence:'She makes a <b>bid</b>.'}),/surface_form/);
});

test('saved fields cannot be replaced by old manual definitions after approval',()=>{
 const fields=reviewedNoteFields(candidate(),{meaning_ru:'bid перевод',meaning_en:'Wrong meaning',extra:'old explanation',audio:'[sound:keep.mp3]',image:'<img src="keep.jpg">'});
 assert.equal(fields.meaning_ru,'Попытка.');assert.equal(fields.meaning_en,'An attempt to achieve something.');assert.equal(fields.audio,'[sound:keep.mp3]');assert.equal(assertReviewedVocabulary(fields).status,'approved');
 assert.throws(()=>assertReviewedVocabulary({...fields,meaning_ru:'Другое значение.'}),/актуальную проверку/);
});

test('HTML entities and safe emphasis preserve the reviewed fingerprint',()=>{
 const c=candidate('bread and butter');c.sentence='The <b>bread and butter</b> isn&#39;t here.';c.grammar.surface_form='bread and butter';c.quality_review=stampReviewedCandidate(c,{model:'test',attempts:1});const fields=reviewedNoteFields(c);assert.match(fields.sentence,/isn&#39;t/);assert.doesNotMatch(fields.sentence,/amp;#39/);assertReviewedVocabulary(fields);
});

test('import preparation fails before any collection mutation and resumes approved items',async()=>{
 const before=dump(),items=['bid','attempt'].map(word=>({sourceGuid:word,fields:{word,sentence:`She makes a <b>${word}</b>.`,audio:'[sound:existing.mp3]'}}));const cache=new Map();let calls=[];
 const raw={notes:items};await assert.rejects(prepareEnglishImportPayload(raw,{enrich:async({word})=>{calls.push(word);if(word==='attempt')throw qualityError('Нужен контекст.');return candidate(word);},onPrepared:item=>cache.set(item.sourceGuid,item)}),/контекст/);
 assert.deepEqual(dump(),before);assert.deepEqual(calls,['bid','attempt']);
 calls=[];const done=await prepareEnglishImportPayload(raw,{preparedByGuid:cache,enrich:async({word})=>{calls.push(word);const c=candidate(word);c.hint_en='A deliberate effort to secure a desired outcome.';c.quality_review=stampReviewedCandidate(c,{model:'test',attempts:1});return c;}});assert.deepEqual(calls,['attempt']);assert.equal(done.notes.length,2);
});

test('a late unreviewed item rolls back generic import templates, deck and all cards',()=>{
 database.resetDatabaseForTests();database.replaceTemplates(templates);const before=dump();const good={sourceGuid:'good',fields:reviewedFixture({word:'hello',sentence:'Say <b>hello</b>.'})};
 assert.throws(()=>database.importPayload({templateSet:{...templates,css:'changed'},deckName:'Must roll back',notes:[good,{sourceGuid:'bad',fields:{word:'incomplete'}}]}));assert.deepEqual(dump(),before);
 const r=database.importPayload({templateSet:templates,deckName:'Reviewed',notes:[good]});assert.equal(r.cardsCreated,4);const stored=database.findNoteBySourceGuid('good');assertReviewedVocabulary(stored);assert.equal(database.importPayload({templateSet:templates,deckName:'Reviewed',notes:[good]}).imported,0);
});

test('English vocabulary import rejects altered approved content and leaves no deck behind',()=>{
 database.resetDatabaseForTests();database.replaceTemplates(templates);const before=dump();const fields=reviewedFixture({word:'hello',sentence:'Say <b>hello</b>.'});fields.meaning_ru='Неутверждённое изменение.';
 assert.throws(()=>database.importEnglishVocabularyPayload({format:1,noteType:'english_context',deckPath:'Rejected',notes:[{sourceGuid:'bad',fields}]}),/проверку качества/);assert.deepEqual(dump(),before);
});

test('already imported GUIDs are skipped without API calls or rewriting their data',async()=>{
 let calls=0;const item={sourceGuid:'existing',fields:{word:'old'}};const result=await prepareEnglishImportPayload({notes:[item]},{alreadyImported:()=>true,enrich:()=>{calls++;throw Error('must not call');}});assert.equal(calls,0);assert.equal(result.notes[0],item);
});

test('import image evidence cannot escape its media root through a symlink',async()=>{
 const root=join(temporary,'media-test');mkdirSync(root);const outside=join(temporary,'outside.png');writeFileSync(outside,'private');symlinkSync(outside,join(root,'escape.png'));
 await assert.rejects(prepareEnglishImportPayload({notes:[{sourceGuid:'x',fields:{word:'bid',image:'<img src="escape.png">'}}]},{mediaDirectory:root,enrich:()=>{throw Error('must not call');}}),/вне каталога/);
});

test('import preserves unrelated deck limits and an existing target limit unless explicitly supplied',()=>{
 database.resetDatabaseForTests();database.replaceTemplates(templates);const target=database.createDeck('English::Vocabulary'),movies=database.createDeck('English::Movies');database.db.prepare('UPDATE decks SET daily_new_limit=? WHERE id=?').run(7,target.id);database.db.prepare('UPDATE decks SET daily_new_limit=? WHERE id=?').run(23,movies.id);
 const fields=reviewedFixture({word:'hello',sentence:'Say <b>hello</b>.'});database.importEnglishVocabularyPayload({format:1,noteType:'english_context',deckPath:'English::Vocabulary',notes:[{sourceGuid:'limit-safe',fields}]});assert.equal(database.getDeck(target.id).daily_new_limit,7);assert.equal(database.getDeck(movies.id).daily_new_limit,23);
});

test('новые правила требуют повторной подготовки старого подтверждения импорта',()=>{
 const fields=reviewedNoteFields(candidate());const meta=JSON.parse(fields.fields_json);meta.QualityReview.version='vocabulary-quality-3';fields.fields_json=JSON.stringify(meta);
 assert.throws(()=>assertReviewedVocabulary(fields),/актуальную проверку/);
});

test('изменение выделения без изменения текста требует новой проверки',()=>{
 const fields=reviewedNoteFields(candidate());
 const changed={...fields,sentence:'She <b>makes</b> a bid.'};
 assert.equal(fields.sentence.replace(/<[^>]*>/g,''),changed.sentence.replace(/<[^>]*>/g,''));
 assert.throws(()=>assertReviewedVocabulary(changed),/актуальную проверку/);
});

test('captured neighbouring context survives saving and is bound to the approval',()=>{
 const c=candidate();c.subtitle_context={version:1,time:12,source:'text-track',language:'en',cues:[{text:'She makes a bid.',start:10,end:14,relation:'current'}]};c.quality_review=stampReviewedCandidate(c,{model:'test',attempts:1});
 const fields=reviewedNoteFields(c),meta=JSON.parse(fields.fields_json);assert.equal(meta.SubtitleContext.cues[0].text,'She makes a bid.');assertReviewedVocabulary(fields);
 meta.SubtitleContext.cues[0].text='A different context.';assert.throws(()=>assertReviewedVocabulary({...fields,fields_json:JSON.stringify(meta)}),/актуальную проверку/);
});
