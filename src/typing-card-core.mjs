// Shared pure card construction for Service and offline Personal.
import { answerLeaks } from './vocabulary-hint.mjs';

export const TYPING_TEMPLATE_ORD = 3;
export const ENGLISH_CARD_ORDS = [0, 1, 2, TYPING_TEMPLATE_ORD];
const escapeHtml = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',hellip:'…',ensp:' ',emsp:' ',thinsp:' ',bull:'•',middot:'·',times:'×',divide:'÷'};
function decodeText(value){return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(original,key)=>{
  if(key[0]!=='#')return ENTITIES[key]??original;
  const code=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
  return code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):'�';
});}
function learningMarkup(value){return String(value||'').replace(/<!--[^]*?-->/g,'').replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');}

export function plainTypingText(value) {
  return decodeText(learningMarkup(value).replace(/<br\s*\/?\s*>/gi,' ').replace(/<\/?[A-Za-z][^>]*>/g,''))
    .normalize('NFC').replace(/\s+/g,' ').trim();
}
export function normalizeTypedAnswer(value) {
  return String(value??'').normalize('NFC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]/gu,'');
}
function markedSentence(value) {
  // We emit only escaped text and our own gap spans, never imported markup.
  // This small tokenizer handles the emphasis used by the existing templates.
  const parts=[];let depth=0;
  for(const part of learningMarkup(value).split(/(<\/?[A-Za-z][^>]*>)/g)){
    if(/^<\/?(?:b|strong|mark)(?:\s|>)/i.test(part)){depth=Math.max(0,depth+(/^<\//.test(part)?-1:1));continue;}
    if(/^<br(?:\s|\/|>)/i.test(part)){parts.push({text:' ',bold:false});continue;}
    if(/^<\/?[A-Za-z][^>]*>$/.test(part))continue;
    parts.push({text:decodeText(part),bold:depth>0});
  }
  const merged=[];
  for(const part of parts){if(merged.at(-1)?.bold===part.bold)merged.at(-1).text+=part.text;else merged.push({...part});}
  const groups=merged.filter(p=>p.bold&&/[\p{L}\p{N}]/u.test(p.text));
  if(!groups.length)return null;
  // Each gap contributes its actual inflected word(s), including separated particles.
  return {answer:groups.map(p=>plainTypingText(escapeHtml(p.text))).join(' '),sentence:merged.map(p=>p.bold&&/[\p{L}\p{N}]/u.test(p.text)?'<span class="typing-gap">[…]</span>':escapeHtml(p.text)).join('').trim(),source:'highlight'};
}
const regexEscape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function unmarkedSentence(value,word){
  const sentence=plainTypingText(value).replace(/\(?\/?b>/gi,'');
  const target=plainTypingText(word).replace(/^to\s+/i,'');
  const tokens=target.split(/\s+/);const first=tokens.shift();
  const forms=[first,...answerLeaks(first,sentence)];
  if(first?.endsWith('s'))forms.push(first.slice(0,-1));
  const pattern='(?:'+[...new Set(forms)].sort((a,b)=>b.length-a.length).map(regexEscape).join('|')+')'+(tokens.length?'\\s+'+tokens.map(regexEscape).join('\\s+'):'');
  const match=new RegExp('(^|[^\\p{L}\\p{N}])('+pattern+')(?=$|[^\\p{L}\\p{N}])','iu').exec(sentence);
  if(!match)return null;
  const start=match.index+match[1].length,end=start+match[2].length;
  return {answer:match[2],sentence:escapeHtml(sentence.slice(0,start))+'<span class="typing-gap">[…]</span>'+escapeHtml(sentence.slice(end)),source:'matched'};
}
export function buildTypingCard(note) {
  const found=markedSentence(note.sentence)||unmarkedSentence(note.sentence,note.word);
  if(!found||!normalizeTypedAnswer(found.answer))throw new Error('В предложении не найдено слово для карточки ввода.');
  const answer=found.answer.trim().replace(/\s+/g,' ');
  const groups=answer.split(/\s+/).map(word=>Array.from(word.normalize('NFC')).map(c=>/[\p{L}\p{N}]/u.test(c)?null:c));
  const cellCount=groups.flat().filter(c=>c===null).length;
  if(cellCount>200)throw new Error('Ответ слишком длинный для карточки ввода.');
  let custom={};try{custom=JSON.parse(note.fields_json||'{}');}catch{}
  let hint=plainTypingText(custom.HintEN||note.meaning_en||note.meaning_ru);
  for(const word of [note.word,answer])for(const leak of answerLeaks(plainTypingText(word),hint))hint=hint.replace(new RegExp('(^|[^A-Za-z])'+regexEscape(leak)+'(?=$|[^A-Za-z])','gi'),(_,prefix)=>prefix+'[…]');
  return {answer,groups,cellCount,promptHtml:found.sentence,hintHtml:escapeHtml(hint),source:found.source};
}
