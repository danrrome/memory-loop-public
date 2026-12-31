import test from "node:test";
import assert from "node:assert/strict";
import {trackCreation,nextPercent} from "../src/personal/creation-progress";

test("parallel events and repeated checks never complete an unsaved card",()=>{
  for(const pair of [["speech","render"],["render","speech"]]){
    const values:number[]=[];
    const mark=trackCreation(v=>values.push(v));
    for(const key of ["start","memory_loop_target_context","vocabulary_style_reference",
      "memory_loop_independent_review","vocabulary_image_plan_review","vocabulary_image_plan_review",
      "unrelated",...pair,"inspected"]) mark(key);
    assert.equal(values.length,8);
    assert.equal(values.at(-1),95);
    assert.ok(values.every((x,i)=>x>(values[i-1]||0)));
  }
});
test("a fast save or delayed frame still animates through intermediate values",()=>{
  let value=0;
  for(let i=0;i<240 && value<100;i++){
    const next=nextPercent(value,100,i%2?16:5000);
    assert.ok(next>value && next-value<6);
    value=next;
  }
  assert.equal(value,100);
  assert.equal(nextPercent(95,95,30000),95);
  assert.equal(nextPercent(75,50,16),75);
});
