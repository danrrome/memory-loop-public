import kuromoji from "kuromoji";
import {toRomaji} from "wanakana";
import {createRequire} from "node:module";
import {dirname,resolve} from "node:path";
import { japaneseStudyTextFields, plain, escape } from "./japanese-study-text.mjs";
export { japaneseStudyTextFields };

let tokenizer;
let initialization;
export function initializeJapaneseStudy() {
  if(!initialization) initialization=new Promise((accept,reject)=>{
    const require=createRequire(import.meta.url);
    const dictionary=resolve(dirname(require.resolve("kuromoji/package.json")),"dict");
    kuromoji.builder({dicPath:dictionary}).build((error,value)=>{
      if(error)reject(error);else{tokenizer=value;accept();}
    });
  });
  return initialization;
}

const KANJI="[\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF々〇〆ヵヶ]";
const FURIGANA=new RegExp(`((?:${KANJI}|[0-9０-９])+)\\[([^\\]\\r\\n]+)\\]`,"g");
const KANA=/^[\u3041-\u3096\u30A1-\u30FAー]+$/u;
export function romaji(reading) {return toRomaji(String(reading||"").normalize("NFKC"),{upcaseKatakana:false}).replaceAll("・"," / ");}

function joinedRomaji(reading,next) {
  const own=romaji(reading);
  if(!/[っんッン]$/.test(reading)||!next)return own;
  const tail=romaji(next),combined=romaji(reading+next);
  return tail&&combined.endsWith(tail)?combined.slice(0,-tail.length):own;
}

function wholeWord(word,reading,highlight="") {
  const marked=[...word].map(c=>c===highlight?`<mark>${escape(c)}</mark>`:escape(c)).join("");
  return `<ruby class="kiku-annot"><rb>${marked}</rb><rt><span class="kiku-reading-stack"><span class="kiku-romaji">${escape(romaji(reading))}</span><span class="kiku-furigana">${escape(reading)}</span></span></rt></ruby>`;
}

// Чтения кандзи берём из исходной фуриганы, а не угадываем по словарю.
// Морфологический разбор нужен только для частиц: は→wa, へ→e, を→o.
export function learnerFurigana(value,{sentence=false,highlight=""}={}) {
  if(!tokenizer)throw new Error("Japanese tokenizer not initialized");
  const chunks=[];
  let offset=0;
  for(const fragment of String(value||"").split(/(<[^>]+>)/g)) {
    if(fragment.startsWith("<")) {
      if(/^<\/?b\s*>$/i.test(fragment))chunks.push({tag:fragment.toLowerCase()});
      else if(/^<br\s*\/?>$/i.test(fragment)){chunks.push({text:"\n",offset});offset++;}
      continue;
    }
    const text=plain(fragment);let position=0;
    for(const match of text.matchAll(FURIGANA)) {
      if(match.index>position){const prefix=text.slice(position,match.index);chunks.push({text:prefix,offset});offset+=prefix.length;}
      chunks.push({text:match[1],reading:match[2],offset});offset+=match[1].length;
      position=match.index+match[0].length;
    }
    if(position<text.length){const tail=text.slice(position);chunks.push({text:tail,offset});offset+=tail.length;}
  }
  const surface=chunks.map(c=>c.text||"").join("");
  const tokens=tokenizer.tokenize(surface).map(t=>({...t,start:t.word_position-1,end:t.word_position-1+t.surface_form.length}));
  const mark=text=>[...text].map(c=>c===highlight?`<mark>${escape(c)}</mark>`:escape(c)).join("");
  const literal=text=>/^\s*$/.test(text)?mark(text):`<span class="kiku-literal">${mark(text)}</span>`;
  const ruby=(text,reading,kanaOnly=false,override="")=>`<ruby class="kiku-annot${kanaOnly?" kiku-kana-annot":""}"><rb>${mark(text)}</rb><rt><span class="kiku-reading-stack"><span class="kiku-romaji">${escape(override||romaji(reading))}</span>${kanaOnly?"":`<span class="kiku-furigana">${escape(reading)}</span>`}</span></rt></ruby>`;
  const following=index=>{
    for(const next of chunks.slice(index+1)) {
      if(next.tag)continue;
      if(next.reading)return next.reading;
      const text=next.text.trimStart();if(!text)continue;
      return text.match(/^[\u3041-\u3096\u30A1-\u30FAー]+/)?.[0]||"";
    }
    return "";
  };
  return chunks.map((chunk,index)=>{
    if(chunk.tag)return chunk.tag;
    if(chunk.reading)return ruby(chunk.text,chunk.reading,false,joinedRomaji(chunk.reading,following(index)));
    const end=chunk.offset+chunk.text.length;
    let cursor=chunk.offset,html="";
    for(const token of tokens.filter(t=>t.end>chunk.offset&&t.start<end)) {
      const from=Math.max(token.start,chunk.offset),to=Math.min(token.end,end);
      if(from>cursor)html+=literal(surface.slice(cursor,from));
      const part=surface.slice(from,to);
      const particle=sentence&&token.pos==="助詞"&&part===token.surface_form?({"は":"wa","へ":"e","を":"o"}[part]||""):"";
      const rest=surface.slice(to,end).trimStart();
      const next=rest?rest.match(/^[\u3041-\u3096\u30A1-\u30FAー]+/)?.[0]||"":following(index);
      html+=KANA.test(part)?ruby(part,part,true,particle||joinedRomaji(part,next)):literal(part);
      cursor=to;
    }
    if(cursor<end)html+=literal(surface.slice(cursor,end));
    return html.replaceAll("\n","<br>");
  }).join("").replace(/(<\/ruby>)(?=(?:<\/?b>)*<ruby)/g,"$1<wbr>");
}


export function japaneseStudyFields(fields,lookup=()=>null) {
  const word=plain(fields.Expression||fields.Word);
  const reading=plain(fields.ExpressionReading||fields.Transcription);
  return {
    ShowRomaji:"1",
    StudyWord:/\p{Script=Han}/u.test(word)&&!String(fields.ExpressionFurigana||"").includes("[")
      ? wholeWord(word,reading)
      : learnerFurigana(fields.ExpressionFurigana||fields.Expression),
    StudySentence:learnerFurigana(fields.SentenceFurigana||fields.Sentence,{sentence:true}),
    ...japaneseStudyTextFields(fields),
    StudyKanji:renderKanjiHelp(fields),
    StudyRelated:renderRelatedHelp(fields,lookup),
  };
}

function renderKanjiHelp(fields) {
  const word=plain(fields.Expression),reading=plain(fields.ExpressionReading);
  return [...String(fields.KanjiDetails||"").matchAll(/<article class="kiku-kanji-card">([\s\S]*?)<\/article>/g)].map(([,body])=>{
    const heading=body.match(/<div class="kiku-kanji-heading"><b[^>]*>(.*?)<\/b><span>(.*?)<\/span><\/div>/);
    if(!heading)return "";
    const kanji=plain(heading[1]),keyword=plain(heading[2]);
    const readings=plain(body.match(/<div class="kiku-kanji-reading">([\s\S]*?)<\/div>/)?.[1]||"");
    const components=plain(body.match(/<div class="kiku-kanji-components">([\s\S]*?)<\/div>/)?.[1]||"").replace(/^Состав:\s*/,"");
    const meta=plain(body.match(/<small>([\s\S]*?)<\/small>/)?.[1]||"");
    const exact=[...String(fields.ExpressionFurigana||"").matchAll(FURIGANA)].find(m=>m[1]===kanji)?.[2];
    return `<article class="kiku-kanji-card"><div class="kiku-kanji-heading"><b lang="ja">${escape(kanji)}</b><span>Смысловая подсказка: ${escape(keyword)}</span></div>
      <p><strong>На этой карточке:</strong> ${escape(word)} — ${escape(reading)} <span class="kiku-romaji-inline">(${escape(romaji(reading))})</span>.</p>
      ${exact?(word===kanji&&reading===exact?"":`<p>Здесь ${escape(kanji)} читается <strong>${escape(exact)}</strong> (${escape(romaji(exact))}).</p>`):"<p>Чтение дано для слова целиком: его нельзя всегда разложить на отдельные чтения знаков.</p>"}
      <p class="kiku-help">Смысловая подсказка помогает узнавать знак. Это не полный перевод каждого слова, в котором он встречается.</p>
      ${components?`<div class="kiku-components"><strong>Графические части:</strong> <span lang="ja">${escape(components)}</span><p>${kanji==="私"?"У 私 слева 禾 (похож на колос), справа 厶. ":"Найди эти элементы внутри формы знака. "}Это подсказка для зрительной памяти, не формула перевода и не способ сложить произношение из частей.</p></div>`:""}
      ${readings?`<details class="kiku-reference"><summary>Другие чтения и проценты — что это?</summary><p>${readings.split(" · ").map(part=>{const m=part.match(/^(.*?)\s+(\d+%)$/);const r=m?m[1]:part;return `<span class="kiku-reading-item">${escape(r)} (${escape(romaji(r))})${m?` — ${m[2]}`:" — процент не указан"}</span>`;}).join("")}</p><p>Это справочная статистика распространённости чтений из jpdb, включённая в Kiku. Например, 91% относится к чтению в данных источника, а не к твоим знаниям. Проценты не дают права выбирать чтение наугад: оно определяется словом и контекстом. Показатели округлены.</p></details>`:""}
      ${meta?`<details class="kiku-reference"><summary>Справочная категория знака</summary><p>${escape(meta)}</p><p>«Кёику» — школьный набор Японии; класс относится к обучению японских школьников, не к твоему уровню. «Топ» — частотная категория знака в справочнике, не прогресс повторения.</p></details>`:""}</article>`;
  }).join("");
}

function renderRelatedHelp(fields,lookup) {
  const groups=[...String(fields.RelatedWords||"").matchAll(/<section class="kiku-related-group">([\s\S]*?)<\/section>/g)];
  return groups.map(([,body])=>{
    const heading=plain(body.match(/<h4[^>]*>(.*?)<\/h4>/)?.[1]||"");
    const shared=heading.match(new RegExp(KANJI))?.[0]||"";
    const entries=[...body.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([,item],index)=>{
      const pick=name=>plain(item.match(new RegExp(`<span class="${name}"[^>]*>([\\s\\S]*?)<\\/span>`))?.[1]||"");
      const word=pick("kiku-related-expression"),reading=pick("kiku-related-reading"),meaning=pick("kiku-related-meaning");
      const related=lookup(word,reading);
      const f=related?.fields||related||{};
      const isWe=word==="私たち"&&reading==="わたしたち";
      return `<details class="kiku-related-word"${index===0?" open":""}><summary><span lang="ja">${escape(word)}</span> — ${escape(isWe?"мы":meaning)}</summary>
        <div class="kiku-related-full" lang="ja">${f.ExpressionFurigana?learnerFurigana(f.ExpressionFurigana,{highlight:shared}):wholeWord(word,reading,shared)}</div>
        <p><strong>Чтение целого слова:</strong> ${escape(reading)} (${escape(romaji(reading))}).</p>
        <p><strong>${isWe?"Значение":"Значение из колоды (англ.)"}:</strong> ${escape(isWe?"мы":meaning)}.</p>
        <p>${isWe?"私 — «я», а たち указывает на группу людей. 私たち — «мы», то есть говорящий вместе с другими. たち написано хираганой и не является частью иероглифа 私.":`Общий кандзи <strong>${escape(shared)}</strong> выделен. Это другое целое слово; его чтение и значение нужно смотреть целиком, а не угадывать по одному знаку.`}</p>
        ${f.Sentence?`<div class="kiku-related-context"><strong>Пример:</strong><div lang="ja">${learnerFurigana(f.SentenceFurigana||f.Sentence,{sentence:true,highlight:shared})}</div><small>${escape(f.SentenceTranslation||"")}</small></div>`:""}</details>`;
    }).join("");
    return entries?`<section class="kiku-related-group"><h4>Общий знак: <span lang="ja">${escape(shared)}</span></h4>${entries}</section>`:"";
  }).join("");
}
