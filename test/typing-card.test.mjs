import { reviewedFixture } from './helpers/reviewed-vocabulary.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{randomUUID}from'node:crypto';
import{buildTypingCard,normalizeTypedAnswer,typingVersion,TYPING_TEMPLATE}from'../src/typing-card.mjs';import{migrateTypingCards}from'../src/typing-migration.mjs';
const temporary=mkdtempSync(join(tmpdir(),'memory-loop-typing-'));process.env.SRS_DATA_DIR=temporary;const database=await import('../src/database.mjs?typing-tests');const{db}=database;
test.after(()=>{db.close();rmSync(temporary,{recursive:true,force:true});});
function base(){database.resetDatabaseForTests();database.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:'T'+ord,front:'{{Word}}',back:'{{MeaningRU}}'}))});return database.createDeck('English::Typing test');}
function make(word='go to',sentence='We <b>go to</b> school.'){const deck=base();const note=database.createNote(deck.id,{word,sentence,meaning_en:'Travel towards a destination.'});const card=database.getCardDetails(database.listCards({deckId:deck.id}).find(c=>c.template_ord===3).id);return{deck,note,card};}
function body(card,answer='',giveUp=false){return{answer,giveUp,requestId:randomUUID(),version:typingVersion(card)};}
function dump(){return Object.fromEntries(['notes','cards','review_log','statistics_events','typing_review_receipts'].map(t=>[t,db.prepare('SELECT * FROM '+t).all()]));}

test('typing model represents word gaps, punctuation and actual inflected forms',()=>{
 const m=buildTypingCard({word:'go to',sentence:'We <b>go to</b> school.',meaning_en:'To go to a place.'});assert.deepEqual(m.groups,[[null,null],[null,null]]);assert.equal(m.cellCount,4);assert.equal(m.answer,'go to');assert.doesNotMatch(m.promptHtml,/go to/);assert.match(m.hintHtml,/\[…\]/);
 assert.equal(buildTypingCard({word:'pin down',sentence:'They <b>pinned</b> him <b>down</b>.'}).answer,'pinned down');
 assert.equal(buildTypingCard({word:'run aground',sentence:'The ship ran aground.'}).answer,'ran aground');
 assert.equal(buildTypingCard({word:'enchantments',sentence:'Enchantment is a clever trick.'}).answer,'Enchantment');
 const apostrophe=buildTypingCard({word:"don't",sentence:"<b>Don't</b> leave."});assert.deepEqual(apostrophe.groups,[[null,null,null,"'",null]]);assert.equal(normalizeTypedAnswer(' DO N’T '),'dont');
});

test('typing prompt escapes imported markup and does not expose highlighted answer',()=>{
 const m=buildTypingCard({word:'secret',sentence:'A <b>secret</b><script>alert(1)</script> &amp; <img src=x onerror=alert(1)> remains.',meaning_en:'A hidden fact.'});assert.doesNotMatch(m.promptHtml,/secret|<script|<img/);assert.match(m.promptHtml,/&amp;/);assert.doesNotMatch(TYPING_TEMPLATE.front,/{{Word}}|{{Audio}}|{{TypingAnswer}}/);
});

test('migration adds only the fourth English card and is repeatable without resetting any progress',()=>{
 const {card,note}=make();db.prepare('DELETE FROM cards WHERE id=?').run(card.id);db.prepare('DELETE FROM templates WHERE ord=3').run();db.prepare('UPDATE cards SET reps=7,stability=9.5,difficulty=4 WHERE note_id=?').run(note.id);
 db.prepare("INSERT INTO templates(ord,name,front,back,css)VALUES(100,'Japanese','','','')").run();db.prepare("INSERT INTO notes(deck_id,word,created_at,note_type)VALUES(?,'日本','2026-10-01','japanese_kiku')").run(note.deck_id);const ja=Number(db.prepare('SELECT max(id) AS id FROM notes').get().id);db.prepare("INSERT INTO cards(note_id,template_ord,due)VALUES(?,100,'2026-10-01')").run(ja);
 const old=db.prepare('SELECT * FROM cards ORDER BY id').all(),notes=db.prepare('SELECT * FROM notes').all();assert.equal(migrateTypingCards(db).inserted,1);assert.deepEqual(db.prepare('SELECT * FROM cards WHERE template_ord!=3 ORDER BY id').all(),old);assert.deepEqual(db.prepare('SELECT * FROM notes').all(),notes);
 const typed=db.prepare('SELECT * FROM cards WHERE template_ord=3').get();assert.equal(typed.state,0);assert.equal(typed.reps,0);assert.equal(migrateTypingCards(db).inserted,0);assert.equal(db.prepare('SELECT count(*) AS n FROM cards WHERE note_id=?').get(ja).n,1);
});

test('manual and generic import paths create four cards for new notes',()=>{
 const {deck,note}=make();assert.equal(database.listCards({deckId:deck.id}).filter(c=>c.note_id===note.id).length,4);
 const result=database.importPayload({deckName:'Imported',templateSet:{css:'',templates:[0,1,2].map(ord=>({ord,name:'T'+ord,front:'{{Word}}',back:'{{Word}}'}))},notes:[{sourceGuid:'typing-import',fields:reviewedFixture({word:'hello',sentence:'Say <b>hello</b>.'})}]});assert.equal(result.cardsCreated,4);assert.equal(database.listCards({deckId:result.deck.id}).length,4);
});

test('incorrect input is read-only; correct input records exactly the green rating once',()=>{
 const{card}=make();const before=dump();const wrong=database.submitTypingAnswer(card.id,body(card,'goxo'));assert.equal(wrong.recorded,false);assert.deepEqual(dump(),before);
 const request=body(card,'Go To');const result=database.submitTypingAnswer(card.id,request);assert.equal(result.correct,true);assert.equal(result.rating,4);assert.equal(database.getCard(card.id).reps,1);assert.equal(db.prepare('SELECT rating FROM review_log').get().rating,4);assert.equal(db.prepare('SELECT count(*) AS n FROM statistics_events').get().n,1);
 const after=dump();assert.deepEqual(database.submitTypingAnswer(card.id,request),result);assert.deepEqual(dump(),after);assert.throws(()=>database.submitTypingAnswer(card.id,{...request,giveUp:true}),e=>e.statusCode===409);assert.throws(()=>database.submitTypingAnswer(card.id,body(card,'goto')),e=>e.statusCode===409);
 assert.deepEqual(after.cards.filter(c=>c.id!==card.id),before.cards.filter(c=>c.id!==card.id));
});

test('not knowing is available before input and records Again while returning the answer',()=>{
 const{card}=make();const r=database.submitTypingAnswer(card.id,body(card,'',true));assert.equal(r.rating,1);assert.equal(r.answer,'go to');assert.equal(r.recorded,true);assert.equal(database.getCard(card.id).state,1);assert.equal(db.prepare('SELECT rating FROM review_log').get().rating,1);
});

test('a concurrent note edit cannot turn a stale spelling exercise into a saved review',()=>{
 const{card,note}=make();const request=body(card,'goto');database.updateNote(note.id,{sentence:'We <b>went to</b> school.'});const before=dump();assert.throws(()=>database.submitTypingAnswer(card.id,request),e=>e.statusCode===409);assert.deepEqual(dump(),before);
});

test('receipt failure rolls back scheduling, reviews and statistics together',()=>{
 const{card}=make();db.exec("CREATE TRIGGER fail_typing_receipt BEFORE INSERT ON typing_review_receipts BEGIN SELECT RAISE(ABORT,'test rollback');END");const before=dump();assert.throws(()=>database.submitTypingAnswer(card.id,body(card,'goto')),/test rollback/);assert.deepEqual(dump(),before);db.exec('DROP TRIGGER fail_typing_receipt');
});

test('typing back renders full lexical content while the front keeps it hidden',async()=>{
 const {renderTemplate}=await import('../public/template-renderer.js');
 const fields={TypingAnswer:'went to',TypingBaseWord:'go to',Transcription:'/ɡəʊ tuː/',MeaningEN:'Travel towards a destination.',MeaningRU:'отправляться куда-либо',Sentence:'We <b>went to</b> the park.',Audio:'[sound:sample.mp3]',Image:'<img src="sample.jpg">',Synonyms:'head for',Source:'Learning example',Extra:'<section>Full contextual explanation and grammar.</section>'};
 const back=renderTemplate(TYPING_TEMPLATE.back,fields);
 for(const text of ['went to','go to','ɡəʊ','Travel towards','отправляться','head for','Learning example','Full contextual explanation','sample.mp3','sample.jpg'])assert.ok(back.includes(text),text);
 const front=renderTemplate(TYPING_TEMPLATE.front,fields);assert.doesNotMatch(front,/Full contextual explanation|отправляться|sample.mp3|head for/);
 const {card}=make();const before=dump();db.prepare("UPDATE templates SET back='outdated' WHERE ord=3").run();assert.equal(migrateTypingCards(db).inserted,0);assert.equal(db.prepare('SELECT back FROM templates WHERE ord=3').get().back,TYPING_TEMPLATE.back);assert.deepEqual(dump(),before);
});
