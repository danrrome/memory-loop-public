import assert from "node:assert/strict";
import test from "node:test";
import { pronunciationRate } from "../src/cards/pronunciation-rate";
import { cardTextPadding } from "../src/cards/card-text-padding";
import type { CardBlock } from "../src/cards/types";
import { localPresentation } from "../src/personal/presentation";
import { reviewPlan } from "../src/personal/automaticity";
import { freshMemory } from "../src/personal/scheduler";
import type { ProductProfile } from "../src/auth/session-api";

test("Personal pronunciation plays at 70 percent without changing sentence clips", () => {
  assert.equal(pronunciationRate(true, "word"), 0.7);
  assert.equal(pronunciationRate(true), 0.7);
  assert.equal(pronunciationRate(true, "sentence"), 1);
  assert.equal(pronunciationRate(false, "word"), 1);
  assert.equal(pronunciationRate(false), 1);
});

test("personal card layout tightens the inside of a word and IPA pair only", () => {
  for (const role of ["prompt", "word"] as const) {
    const blocks:CardBlock[] = [{role,nodes:[]},{role:"transcription",nodes:[]},{role:"context",nodes:[]}];
    assert.deepEqual(cardTextPadding(blocks,0),{paddingTop:8,paddingBottom:0});
    assert.deepEqual(cardTextPadding(blocks,1),{paddingTop:1,paddingBottom:8});
    assert.deepEqual(cardTextPadding(blocks,2),{});
    assert.deepEqual(cardTextPadding(blocks.slice(0,1),0),{paddingTop:8,paddingBottom:8});
    assert.deepEqual(cardTextPadding(blocks.slice(1),0),{paddingTop:8,paddingBottom:8});
  }
});

test("one pronunciation caption accompanies synthetic audio while ordinary recordings keep no caption", () => {
  const id="c0a5ff54-4d58-4ff7-8a90-71875325ca5c";
  for (const synthetic of [true,false]) {
    const result=localPresentation({id:"1",ord:1,version:1},{
      id:"2",deck_id:"1",version:1,note_type:"english_context",media:[{id,field:"audio",kind:"audio"}],
      fields:{word:"board",transcription:"/bɔːd/",audio:"[sound:"+id+"]",meaning_ru:"доска",
        audio_meta:JSON.stringify({status:"found",synthetic,accent:"British RP"})}
    },"English",[{id,path:id,kind:"audio",mime_type:"audio/wav"}],{},{units:[]});
    for(const side of [result.front,result.back]) {
      const audio=side.blocks.find(block=>block.role==="pronunciation")!;
      assert.equal(audio.nodes.filter(n=>n.type==="audio").length,1);
      assert.equal(JSON.stringify(audio).split("British RP").length,synthetic ? 2 : 1);
    }
  }
});

test("changing the card layout preserves the second Easy interval and the 2/10 ceiling",()=>{
  const at=new Date("2026-12-30T22:00:00.000Z");
  const profile={study_time_zone:"Europe/London",request_retention:0.95} as ProductProfile;
  const first=reviewPlan(freshMemory(at),4,at,profile);
  const second=reviewPlan(first.next,4,new Date(first.next.due),profile);
  assert.equal(first.next.automaticity,1);
  assert.equal(second.next.automaticity,2);
  assert.equal(second.next.scheduled_days,1);
  assert.equal(second.next.due,"2027-01-01T00:00:00.000Z");
});
