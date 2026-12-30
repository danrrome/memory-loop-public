import type { SqlDriver } from "../cache/store";
import type { ProductProfile } from "../auth/session-api";
import { firstSenseOrd, activeCard } from "./active-cards";
import { initialScore } from "./automaticity";
import { dateKey, freshMemory } from "./scheduler";
import { plainTypingText as plain } from "../../../../src/typing-card-core.mjs";
import { answerLeaks } from "../../../../src/vocabulary-hint.mjs";

// A reading is optional, so reversing the upgrade needs no changes to old entries.
export type SenseReading = { headword: string; ipa: string; asset_id: string };
export type Sense = { ru:string; en:string; example:string; pos:string; reading?: SenseReading };
const installed = "personal-two-types-v1";
export const senseKey = (id:number) => "personal-senses:"+id;
export const initialKey = (id:number) => "personal-score:"+id;
export const deckHintKey = (id:number) => "personal-typing-hints:"+id;
export const globalHintKey = "personal-typing-hints";

// Synonyms within a single entry stay together. Different parts of speech
// can have independent targets even when their translations look alike.
function gloss(value:string) {
  return plain(value).toLowerCase().replace(/\u0451/g,String.fromCharCode(1077)).replace(/\([^)]*\)/g,"")
    .split(/[,;•]/).map(x=>x.trim().replace(/[.?!]+$/,"")).filter(Boolean);
}
export function sameSense(a:Sense,b:Sense) {
  if (a.pos && b.pos && a.pos!==b.pos) return false;
  const words = gloss(a.ru), other = gloss(b.ru);
  return words.some(word=>other.includes(word)) ||
    !!a.en && plain(a.en).toLowerCase()===plain(b.en).toLowerCase();
}
const escape = (s:string) => s.replace(/[.*+?^{}$()|[\]\\]/g,"\\$&");
export function blankTarget(example:string,answer:string) {
  const text=plain(example), target=plain(answer);
  if (!target) return "";
  const pattern=escape(target).replace(/\s+/g,"\\s+").replace(/['’]/g,"['’]");
  const gaps=text.replace(new RegExp("(^|[^\\p{L}\\p{N}])"+pattern+"(?=$|[^\\p{L}\\p{N}])","giu"),"$1[…]");
  if(gaps!==text)return gaps;
  // For interrupted phrases only mask complete, ordered matches in one
  // clause. Objects and modifiers between the answer words remain visible.
  const parts=target.split(/\s+/);
  if(parts.length<2)return "";
  const tokens=Array.from(text.matchAll(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu));
  const lower=(v:string)=>v.replace(/’/g,"'").toLowerCase();
  for(let start=0;start<tokens.length;start++){
    if(lower(tokens[start][0])!==lower(parts[0]))continue;
    const spans=[tokens[start]];
    let k=start+1;
    for(let i=1;i<parts.length;i++){
      const prev=spans[spans.length-1], end=prev.index!+prev[0].length;
      const max=Math.min(k+9,tokens.length);
      while(k<max && lower(tokens[k][0])!==lower(parts[i]))k++;
      if(k===max || /[.!?;:]/.test(text.slice(end,tokens[k].index)))break;
      spans.push(tokens[k++]);
    }
    if(spans.length!==parts.length)continue;
    let masked=text;
    for(const span of spans.reverse())masked=masked.slice(0,span.index)+"[…]"+masked.slice(span.index!+span[0].length);
    return masked;
  }
  return "";
}
export function usableExample(example:string,word:string) {
  const masked=blankTarget(example,word);
  return masked.length>=6 && masked.length<=420 && !answerLeaks(word,masked).length;
}

// Keep a dictionary entry in the reference section if its example contains
// only a synonym. Never hide a different word in order to manufacture a gap.
export function selectSenses(fields:Record<string,string>) {
  const word=plain(fields.word), extra=fields.extra||"";
  const primary:Sense={ru:plain(fields.meaning_ru),en:plain(fields.meaning_en),example:plain(fields.sentence),pos:""};
  const chosen=[primary];
  for(const part of extra.split(/<li class="dictionary-sense(?: dictionary-sense-context)?">/).slice(1)){
    const item=part.split("</ol>")[0];
    const pos=plain(item.match(/<em>(.*?)<\/em>/s)?.[1]||"");
    const ru=plain(item.match(/class="dictionary-translation">(.*?)<\/div>/s)?.[1]||"");
    const en=plain(item.match(/class="dictionary-definition">(.*?)<\/div>/s)?.[1]||"");
    if(!primary.pos)primary.pos=pos;
    if(!ru || !en || !/[а-яё]/i.test(ru) || answerLeaks(word,ru).length)continue;
    const options=item.match(/class="dictionary-examples">(.*?)<\/ul>/s)?.[1]||"";
    const example=Array.from(options.matchAll(/<li>(.*?)<\/li>/gs),m=>plain(m[1]))
      .find(text=>usableExample(text,word) && text.split(/\s+/).length>=3);
    if(!example)continue;
    const next={ru,en,pos,example};
    if(!chosen.some(s=>sameSense(s,next)))chosen.push(next);
  }
  return chosen.slice(1);
}

export async function readSenses(db:SqlDriver,noteId:number):Promise<Sense[]> {
  const row=await db.getFirstAsync<{value:string}>("SELECT value FROM metadata WHERE key=?",senseKey(noteId));
  return row ? JSON.parse(row.value) : [];
}

// Additional meanings have stable internal ordinals and fresh schedules.
export async function appendSenses(db:SqlDriver,noteId:number,existing:Sense[],add:Sense[],at:Date) {
  if(!add.length)return;
  const next=[...existing,...add];
  await db.runAsync("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)",senseKey(noteId),JSON.stringify(next));
  const memory=JSON.stringify(freshMemory(at));
  for(let i=existing.length;i<next.length;i++)
    await db.runAsync("INSERT INTO cards(note_id,ord,state,due,memory) VALUES(?,?,0,?,?)",noteId,firstSenseOrd+i,at.toISOString(),memory);
}

// One journal transaction inserts metadata and new cards only. Existing
// memory and deadlines remain byte-for-byte identical through the upgrade.
export async function prepareStudyModes(db:SqlDriver,at:Date,profile:ProductProfile) {
  if(await db.getFirstAsync("SELECT 1 FROM metadata WHERE key=?",installed))return;
  const zone=profile.study_time_zone, day=dateKey(at,zone);
  await db.execAsync("BEGIN IMMEDIATE");
  try{
    const old=await db.getAllAsync<{id:number;state:number;due:string}>(
      "SELECT c.id,c.state,c.due FROM cards c JOIN notes n ON n.id=c.note_id WHERE c.state<>0 AND "+activeCard);
    const scores=old.map(c=>[initialKey(c.id),String(initialScore(c.state,c.due,day,zone))]);
    for(let i=0;i<scores.length;i+=200)
      await db.runAsync("INSERT OR IGNORE INTO metadata(key,value) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)",JSON.stringify(scores.slice(i,i+200)));
    let last=0;
    const fresh=JSON.stringify(freshMemory(at));
    for(;;){
      // Never load the entire library of dictionary HTML into memory.
      const batch=await db.getAllAsync<{id:number; fields:string}>(
        "SELECT id,fields FROM notes WHERE id>? AND note_type='english_context' ORDER BY id LIMIT 64",last);
      if(!batch.length)break;
      last=batch[batch.length-1].id;
      const meta:Array<[string,string]>=[],ids:number[][]=[];
      for(const row of batch){
        const senses=selectSenses(JSON.parse(row.fields));
        if(!senses.length)continue;
        meta.push([senseKey(row.id),JSON.stringify(senses)]);
        senses.forEach((_,i)=>ids.push([row.id,firstSenseOrd+i]));
      }
      if(!meta.length)continue;
      await db.runAsync("INSERT INTO metadata(key,value) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)",JSON.stringify(meta));
      await db.runAsync("INSERT INTO cards(note_id,ord,state,due,memory) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),0,?,? FROM json_each(?)",at.toISOString(),fresh,JSON.stringify(ids));
    }
    await db.runAsync("INSERT INTO metadata(key,value) VALUES(?,?)",installed,day);
    await db.execAsync("COMMIT");
  }catch(e){await db.execAsync("ROLLBACK");throw e;}
}
