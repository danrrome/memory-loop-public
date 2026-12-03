import test from "node:test";
import assert from "node:assert/strict";
import {initializeJapaneseStudy,learnerFurigana,japaneseStudyFields,romaji} from "../src/japanese-study.mjs";
import {japaneseNoteExplanation} from "../src/japanese-study-notes.mjs";
import {JAPANESE_TEMPLATE} from "../src/japanese-template.mjs";
import {renderTemplate} from "../public/template-renderer.js";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
await initializeJapaneseStudy();
const latin=html=>[...html.matchAll(/<span class="kiku-romaji">(.*?)<\/span>/g)].map(m=>m[1]);

test("ромадзи используют исходное чтение кандзи и правильное wa частицы",()=>{
  const html=learnerFurigana("<b>私[わたし]</b>はアンです。",{sentence:true});
  assert.deepEqual(latin(html),["watashi","wa","an","desu"]);
  assert.match(html,/<b><ruby/);assert.match(html,/kiku-furigana">わたし/);
  assert.doesNotMatch(html,/\[わたし\]/);
});
test("は в слове не подменяется частицей; を и へ в предложении читаются o/e",()=>{
  assert.equal(romaji("はは"),"haha");
  const html=learnerFurigana("母[はは]は 家[いえ]へ 行[い]きます。 水[みず]を 飲[の]みます。",{sentence:true});
  const parts=latin(html);assert.equal(parts[0],"haha");assert.ok(parts.includes("wa"));assert.ok(parts.includes("e"));assert.ok(parts.includes("o"));
});
test("маленькая っ и разделительное n сохраняются между блоками фуриганы",()=>{
  assert.equal(latin(learnerFurigana("結[けっ] 婚[こん]")).join(""),"kekkon");
  assert.equal(latin(learnerFurigana("安[あん] 易[い]")).join(""),"an&#039;i");
});
test("исходная фуригана над цифрами тоже сохраняется",()=>{
  const html=learnerFurigana("1[いち] 時[じ] 間[かん]です。",{sentence:true});
  assert.doesNotMatch(html,/\[|\]/);assert.deepEqual(latin(html),["ichi","ji","kan","desu"]);
});
test("watashi: пояснение отличается от formal, общая часть выделяется и есть пример",()=>{
  const fields={Expression:"私",ExpressionReading:"わたし",ExpressionFurigana:"私[わたし]",MainDefinition:"I (polite, general)",Sentence:"<b>私</b>はアンです。",SentenceFurigana:"<b>私[わたし]</b>はアンです。",SentenceTranslation:"I am Ann.",Notes:"Can also be read わたくし (formal) and あたし (feminine).",KanjiDetails:'<article class="kiku-kanji-card"><div class="kiku-kanji-heading"><b lang="ja">私</b><span>Я</span></div><div class="kiku-kanji-reading">わたし 91% · わたくし 7%</div><div class="kiku-kanji-components">Состав: 禾 · 厶</div><small>Кёику (6-й класс)</small></article>',RelatedWords:'<section class="kiku-related-group"><h4 lang="ja">私 · Я</h4><ul><li><span class="kiku-related-expression" lang="ja">私たち</span><span class="kiku-related-reading" lang="ja">わたしたち</span><span class="kiku-related-meaning">we</span></li></ul></section>'};
  const original=JSON.stringify(fields);
  const study=japaneseStudyFields(fields,()=>({ExpressionFurigana:"私[わたし]たち",Sentence:"私たちは友達です。",SentenceFurigana:"私[わたし]たちは 友達[ともだち]です。",SentenceTranslation:"We are friends."}));
  assert.equal(JSON.stringify(fields),original);
  assert.match(study.StudyNotes,/более официально/);assert.match(study.StudyRelated,/たち указывает на группу/);
  assert.match(study.StudyRelated,/<mark>私<\/mark>/);assert.match(study.StudyRelated,/Пример/);
  assert.match(study.StudyKanji,/не к твоим знаниям/);assert.match(study.StudyKanji,/не формула перевода/);
  assert.match(study.StudyKanji,/японских школьников/);
  const back=renderTemplate(JAPANESE_TEMPLATE.back,{...fields,...study});
  assert.doesNotMatch(back,/class="kiku-reading"/);assert.doesNotMatch(back,/{{/);
  const front=renderTemplate(JAPANESE_TEMPLATE.front,{...fields,...study});
  assert.doesNotMatch(front,/watashi|kiku-romaji|わたし/);
  const without=renderTemplate(JAPANESE_TEMPLATE.back,{...fields,...study,ShowRomaji:""});assert.doesNotMatch(without,/kiku-back romaji-on/);
});
test("при отсутствии соседней заметки смешанное слово не оставляет сырые скобки",()=>{
  const fields={Expression:"私",ExpressionReading:"わたし",ExpressionFurigana:"私[わたし]",RelatedWords:'<section class="kiku-related-group"><h4>私</h4><ul><li><span class="kiku-related-expression">私たち</span><span class="kiku-related-reading">わたしたち</span><span class="kiku-related-meaning">we</span></li></ul></section>'};
  const study=japaneseStudyFields(fields);assert.doesNotMatch(study.StudyRelated,/私たち\[わたしたち\]/);assert.match(study.StudyRelated,/watashitachi/);
});
test("русская пользовательская заметка не заменяется старой встроенной подсказкой",()=>{
  assert.equal(japaneseNoteExplanation("私","Моя новая заметка"),"Моя новая заметка");
});
test("пробел на переключателе ромадзи не переворачивает карточку",()=>{
  const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
  const source=app.match(/function handleKeyboard\(event\) \{[\s\S]*?\n}/)[0];
  let shown=0,prevented=0;
  const context={isTypingStudy:()=>false,elements:{studyView:{hidden:false}},state:{busy:false,answerShown:false},revealAnswer:()=>shown++,submitRating:()=>{},event:{code:"Space",target:{tagName:"INPUT"},preventDefault:()=>prevented++}};
  runInNewContext(source+"; handleKeyboard(event);",context);
  assert.equal(shown,0);assert.equal(prevented,0);
  context.event.target.tagName="BODY";
  runInNewContext(source+"; handleKeyboard(event);",context);
  assert.equal(shown,1);assert.equal(prevented,1);
});
