import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSubtitleContext, pickSubtitleSentence, subtitleContextOf} from '../src/subtitle-context.mjs';

const context=()=>({version:1,time:12,source:'text-track',language:'en',cues:[{text:'The river is cold.',start:8,end:10,relation:'previous'},{text:'She waded in.',start:10,end:14,relation:'current'},{text:'The water reached her knees.',start:14,end:18,relation:'next'}]});
test('bounded subtitle snapshot retains only supported fields',()=>{
 const raw={...context(),url:'https://private.example/token',password:'not-a-real-password'};
 const c=normalizeSubtitleContext(raw);assert.equal(c.cues.length,3);assert.equal(c.cues[1].relation,'current');assert.equal(c.url,undefined);assert.equal(c.password,undefined);
 assert.equal(subtitleContextOf({fields_json:JSON.stringify({SubtitleContext:c})}).cues[0].text,'The river is cold.');
});
test('oversized or invalid context is rejected before any model request',()=>{
 for(const raw of [{...context(),version:2},{...context(),cues:Array(9).fill(context().cues[0])},{...context(),cues:[{text:'x'.repeat(601)}]},{...context(),time:Infinity},{...context(),cues:[{text:'A line',start:9,end:2}]}])assert.throws(()=>normalizeSubtitleContext(raw),RangeError);
});
test('distant cue is excluded and native timing overrides a false current label',()=>{
 const raw=context();raw.cues[0]={text:'An old episode line.',start:0,end:1};raw.time=70;assert.equal(normalizeSubtitleContext(raw),null);
 const c=context();c.cues[0].relation='current';assert.equal(normalizeSubtitleContext(c).cues[0].relation,'previous');
});
test('example prefers the current cue, then recent past, never a future line',()=>{
 const c=normalizeSubtitleContext(context());assert.equal(pickSubtitleSentence(c,text=>text.includes('waded')),'She waded in.');assert.equal(pickSubtitleSentence(c,text=>text.includes('river')),'The river is cold.');assert.equal(pickSubtitleSentence(c,text=>text.includes('knees')),'');
});
