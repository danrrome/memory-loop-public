import test from "node:test";
import assert from "node:assert/strict";
import type { Note } from "../src/notes/types";
import { localPresentation } from "../src/personal/presentation";
import { fieldsForMeaning, readingFor } from "../src/personal/pronunciation";
import type { Sense } from "../src/personal/meanings";

const primary = "11ec637a-d91b-458f-adda-3072d67b2ce2";
const alternate = "2ad8aef5-dc39-4d65-b5f3-9cb7ee802bbb";
const note: Note = {
  id: "8", deck_id: "4", version: 6, note_type: "english_context",
  fields: {word:"row", sentence:"We sit in the front <b>row</b>.", meaning_ru:"ряд",
    transcription:"/rəʊ/", audio:"[sound:"+primary+"]"},
  media: [primary,alternate].map(id=>({id,kind:"audio",field:"audio"})),
};
const dispute: Sense = {
  ru:"ссора", en:"an argument", example:"They have a row about money.", pos:"noun",
  reading:{headword:"row",ipa:"/raʊ/",asset_id:alternate},
};
const rowing: Sense = {ru:"грести",en:"propel a boat",pos:"verb",example:"We row across the lake."};
function show(ord: number, specific?: Sense) {
  return localPresentation({id:"33",version:1,ord},note,"English",
    [primary,alternate].map(id=>({id,kind:"audio",mime_type:"audio/wav",path:id})),
    {},{units:[dispute,rowing],specific});
}
test("recognition plays the headword and pairs the alternate audio with its meaning on the back",()=>{
  const result=show(1);
  assert.ok(JSON.stringify(result.front).includes(primary));
  assert.ok(!JSON.stringify(result.front).includes(alternate));
  const lines=result.back.blocks;
  const index=lines.findIndex(b=>b.role==="translation"&&JSON.stringify(b).includes("ссора"));
  assert.ok(index>0);
  assert.match(JSON.stringify(lines[index]),/raʊ/);
  assert.ok(JSON.stringify(lines[index+1]).includes(alternate));
  assert.equal(JSON.stringify(result.back).split(primary).length,2);
});
test("typing keeps the sound and IPA off the question and selects them by meaning on the back",()=>{
  for(const sense of [undefined,rowing,dispute]){
    const card=show(3,sense);
    const front=JSON.stringify(card.front),back=JSON.stringify(card.back);
    assert.equal(card.typing?.answer,"row");
    assert.doesNotMatch(front,/pronunciation|asset_id|rəʊ|raʊ/);
    assert.ok(back.includes(sense===dispute?alternate:primary));
    assert.ok(!back.includes(sense===dispute?primary:alternate));
    assert.ok(back.includes(sense===dispute?"/raʊ/":"/rəʊ/"));
  }
});
test("a stale or unrelated attachment cannot supply a different meaning's sound",()=>{
  assert.equal(readingFor({...note,media:[]},dispute),undefined);
  assert.equal(readingFor({...note,fields:{word:"another"}},dispute),undefined);
  assert.equal(readingFor({...note,media:[{id:alternate,kind:"image",field:"image"}]},dispute),undefined);
  assert.equal(fieldsForMeaning(note,dispute).transcription,"/raʊ/");
  assert.equal(fieldsForMeaning(note,rowing).transcription,"/rəʊ/");
  assert.equal(note.fields.transcription,"/rəʊ/");
});
