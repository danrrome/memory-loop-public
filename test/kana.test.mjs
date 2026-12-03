import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {buildKanaCurriculum} from "../src/kana-data.mjs";
import {KANA_TEMPLATE} from "../src/kana-template.mjs";
import {renderTemplate} from "../public/template-renderer.js";
import {applyRating,fsrsCardToRow} from "../src/scheduler.mjs";

// Finish asynchronous setup before registering any tests. Otherwise the root
// cleanup hook can race with tests registered after the top-level await.
const scratch=mkdtempSync(resolve(tmpdir(),"memory-loop-kana-test-"));
process.env.SRS_DATA_DIR=scratch;
const dbModule=await import(`../src/database.mjs?kana-test=${Date.now()}`);
test.after(()=>{dbModule.db.close();rmSync(scratch,{recursive:true,force:true});});

const curriculum=buildKanaCurriculum();
test("две полные современные азбуки: 132/167, без повторов GUID",()=>{
  assert.deepEqual(curriculum.decks.map(d=>[d.name,d.notes.length,d.dailyNewLimit]),[["Japanese::Hiragana",132,10],["Japanese::Katakana",167,10]]);
  const notes=curriculum.decks.flatMap(d=>d.notes);
  assert.equal(new Set(notes.map(n=>n.sourceGuid)).size,299);
  for(const d of curriculum.decks) {
    assert.equal(d.notes.filter(n=>n.category==="Основные знаки").length,46);
    assert.equal(d.notes.filter(n=>n.category.startsWith("Дакутэн")).length,20);
    assert.equal(d.notes.filter(n=>n.category.startsWith("Хандакутэн")).length,5);
    assert.equal(d.notes.filter(n=>n.category==="Сочетания — ёон").length,33);
    for(const n of d.notes) {
      assert.ok(n.reading&&n.explanation&&n.question&&n.source,n.word);
      assert.ok(n.audio.url||n.audio.text,n.word);
      if(n.category==="Особые правила") assert.ok(n.example&&n.exampleReading,n.word);
    }
  }
  const kata=curriculum.decks[1].notes;
  for(const word of "ティ ディ トゥ ドゥ ファ フィ フェ フォ ウィ ウェ ウォ イェ ヴァ ヴィ ヴェ ヴォ テュ デュ フュ ヴュ".split(" "))assert.ok(kata.some(n=>n.word===word),word);
  for(const word of ["は（частица）","へ（частица）","を（частица）","っ","ああ","えい","おう"])assert.ok(curriculum.decks[0].notes.some(n=>n.word===word),word);
});

test("особые знаки озвучиваются на примерах, а маленькие гласные видны в примере",()=>{
  for(const deck of curriculum.decks) {
    const small=deck.notes.find(n=>n.word===(deck.script==="hiragana"?"っ":"ッ"));
    assert.notEqual(small.audio.text,small.word);
    assert.ok(small.audioLabel.includes(small.audio.text));
    for(const note of deck.notes.filter(n=>n.sourceGuid.includes(":rule-small-")&&"ぁぃぅぇぉァィゥェォ".includes(n.word)))assert.ok(note.example.includes(note.word),note.word);
  }
});

test("шаблон каны не раскрывает чтение/аудио до переворота",()=>{
  const fields={Word:"きゅ",Transcription:"kyu",Audio:"[sound:kana/kyu.mp3]",MeaningRU:"Один слог",Extra:"Маленькая ゅ",ScriptTitle:"Хирагана",Question:"Как читается?",Category:"Сочетания",VoiceLabel:"Запись",AudioLabel:"Произношение"};
  const front=renderTemplate(KANA_TEMPLATE.front,fields);
  const back=renderTemplate(KANA_TEMPLATE.back,fields);
  assert.match(front,/きゅ/);
  assert.doesNotMatch(front,/kyu|<audio|Один слог/);
  assert.match(back,/kyu/);assert.match(back,/<audio/);assert.match(back,/Один слог/);
  assert.doesNotMatch(back,/{{|Kaishi|Kiku RU/);
});

const payload={format:1,decks:curriculum.decks.map(d=>({name:d.name,dailyNewLimit:d.dailyNewLimit,notes:d.notes.map(n=>({sourceGuid:n.sourceGuid,fields:{word:n.word,transcription:n.reading,meaning_ru:n.explanation,audio:"[sound:test.mp3]",audio_meta:'{"status":"found"}',fields_json:JSON.stringify({Category:n.category})}}))}))};
test("импорт даёт по одной карточке, сохраняет старый FSRS, при повторе не меняет лимиты",()=>{
  dbModule.replaceTemplates({css:"",templates:[0,1,2].map(ord=>({ord,name:`English ${ord}`,front:"{{Word}}",back:"{{Word}}"}))});
  const english=dbModule.createDeck("English::Test");
  const kaishi=dbModule.createDeck("Japanese::Kaishi 1.5k");
  const old=dbModule.createNote(english.id,{word:"existing"});
  const card=dbModule.nextDueCard(english.id,new Date());
  const now=new Date();const result=applyRating(card,3,now);
  dbModule.saveReview(card,fsrsCardToRow(result.card),{rating:3,reviewed_at:now.toISOString()});
  const beforeCards=dbModule.db.prepare("SELECT * FROM cards ORDER BY id").all();
  const beforeReviews=dbModule.db.prepare("SELECT * FROM review_log ORDER BY id").all();
  const imported=dbModule.importKanaPayload(payload,{now:new Date(Date.now()-1000)});
  assert.deepEqual(imported.decks.map(d=>d.imported),[132,167]);
  assert.equal(imported.previousStateUnchanged,true);
  assert.deepEqual(dbModule.db.prepare("SELECT * FROM cards WHERE note_id=? ORDER BY id").all(old.id),beforeCards);
  assert.deepEqual(dbModule.db.prepare("SELECT * FROM review_log ORDER BY id").all(),beforeReviews);
  assert.equal(dbModule.getDeck(kaishi.id).daily_new_limit,10);
  assert.equal(dbModule.templateCount(),3);
  assert.equal(dbModule.db.prepare("SELECT COUNT(*) AS n FROM cards WHERE template_ord=101").get().n,299);
  const parent=dbModule.listDecks().find(d=>d.name==="Japanese");
  assert.equal(parent.aggregate_daily_new_limit,30);
  const hira=imported.decks[0].deck;
  dbModule.updateDeckSettings(hira.id,{dailyNewLimit:7});
  const again=dbModule.importKanaPayload(payload);
  assert.deepEqual(again.decks.map(d=>[d.imported,d.skipped]),[[0,132],[0,167]]);
  assert.equal(dbModule.getDeck(hira.id).daily_new_limit,7);
  const first=dbModule.nextDueCard(hira.id,new Date());assert.ok(curriculum.decks[0].notes.some(n=>n.word===first.word));
  const beforeEdit=dbModule.getCard(first.id);
  dbModule.updateNote(first.note_id,{transcription:"updated reading"},{deckId:kaishi.id});
  assert.equal(dbModule.getNote(first.note_id).transcription,"updated reading");
  assert.deepEqual(dbModule.getCard(first.id),beforeEdit);
  assert.equal(dbModule.db.prepare("SELECT COUNT(*) AS n FROM cards WHERE note_id=?").get(first.note_id).n,1);
});

test("испорченный payload не записывает частичную колоду",()=>{
  const before=dbModule.db.prepare("SELECT COUNT(*) AS n FROM notes").get().n;
  const broken=structuredClone(payload);broken.decks[1].notes[0].fields.audio="";
  assert.throws(()=>dbModule.importKanaPayload(broken),/audio/);
  assert.equal(dbModule.db.prepare("SELECT COUNT(*) AS n FROM notes").get().n,before);
  const duplicate=structuredClone(payload);duplicate.decks[1].notes[1].sourceGuid=duplicate.decks[1].notes[0].sourceGuid;
  assert.throws(()=>dbModule.importKanaPayload(duplicate),/GUID/);
});
