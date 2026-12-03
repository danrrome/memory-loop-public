import test from "node:test";
import assert from "node:assert/strict";
import {
  applyProductRating,
  previewProductRatings,
} from "../src/product/study-scheduler.mjs";
import { studyDayAfter } from "../src/day-boundary.mjs";
test('owner Again delay matches the preview and leaves other ratings and memory calculations intact', () => {
  const at = new Date('2026-11-08T12:00:00Z');
  const row = {due:at.toISOString(),stability:3,difficulty:5,elapsed_days:2,scheduled_days:2,learning_steps:0,reps:7,lapses:1,state:2,last_review:'2026-11-06T12:00:00Z'};
  const base = {time_zone:'Europe/London',parameters:{enable_fuzz:false}};
  for (const minutes of [1,10,1440]) {
    const config = {...base,again_delay_minutes:minutes};
    const next = applyProductRating(row,1,at,config).card, original = applyProductRating(row,1,at,base).card;
    assert.equal(next.due-at,minutes*60000); assert.equal(next.scheduled_days,0);
    for (const key of ['stability','difficulty','reps','lapses','state','learning_steps']) assert.equal(next[key],original[key]);
    assert.equal(previewProductRatings(row,at,config)[0].interval_seconds,minutes*60);
    for (const rating of [3,4]) assert.deepEqual(applyProductRating(row,rating,at,config).card,applyProductRating(row,rating,at,base).card);
  }
  assert.throws(()=>applyProductRating(row,1,at,{...base,again_delay_minutes:0}));
});
test("product review days align to the accounts zone without changing minute steps", () => {
  const at = new Date("2026-10-10T18:00:00Z"),
    base = {
      due: at.toISOString(),
      stability: 0,
      difficulty: 0,
      elapsed_days: 0,
      scheduled_days: 0,
      learning_steps: 0,
      reps: 0,
      lapses: 0,
      state: 0,
      last_review: null,
    };
  const minute = applyProductRating(base, 1, at, "Asia/Tokyo");
  assert.equal(minute.card.due - at, 60000);
  const easy = applyProductRating(base, 4, at, "Asia/Tokyo");
  assert.equal(
    easy.card.due.toISOString(),
    studyDayAfter(at, easy.card.scheduled_days, "Asia/Tokyo").toISOString(),
  );
  assert.equal(previewProductRatings(base, at, "Asia/Tokyo").length, 3);
});

test('different owner parameters and time zones do not mutate a shared scheduler',async()=>{
 const {normalizeParameters}=await import('../src/product/scheduling-settings.mjs');
 const at=new Date('2026-10-13T18:00:00Z'),row={due:at.toISOString(),stability:0,difficulty:0,elapsed_days:0,scheduled_days:0,learning_steps:0,reps:0,lapses:0,state:0,last_review:null};
 const a={time_zone:'Asia/Tokyo',parameters:normalizeParameters({learning_steps:['2m','20m']})},b={time_zone:'Europe/Kyiv',parameters:normalizeParameters({learning_steps:['3m','30m']})};
 const original=JSON.stringify([a,b]);assert.equal(applyProductRating(row,1,at,a).card.due-at,120000);assert.equal(applyProductRating(row,1,at,b).card.due-at,180000);assert.equal(applyProductRating(row,1,at,a).card.due-at,120000);assert.equal(JSON.stringify([a,b]),original);
 assert.throws(()=>normalizeParameters({request_retention:2}));assert.throws(()=>normalizeParameters({learning_steps:['bad']}));
});
test('account calendar dates survive spring/fall DST without changing minute steps',()=>{
 const row={due:'2026-03-29T00:30:00Z',stability:1,difficulty:5,elapsed_days:0,scheduled_days:0,learning_steps:0,reps:1,lapses:0,state:1,last_review:'2026-03-28T22:00:00Z'};
 for(const timestamp of ['2026-03-29T00:30:00Z','2026-10-25T00:30:00Z']){
  const at=new Date(timestamp),result=applyProductRating({...row,due:timestamp,last_review:new Date(at-86400000).toISOString()},4,at,'Europe/London');assert.equal(result.card.due.toISOString(),studyDayAfter(at,result.card.scheduled_days,'Europe/London').toISOString());
 }
});

test('three grade options include numeric estimates without Hard and match scheduling at the same instant',()=>{
 const at=new Date('2026-10-13T12:00:00Z'),row={due:at.toISOString(),stability:0,difficulty:0,elapsed_days:0,scheduled_days:0,learning_steps:0,reps:0,lapses:0,state:0,last_review:null};const options=previewProductRatings(row,at,'Asia/Tokyo');assert.deepEqual(options.map(x=>x.rating),[1,3,4]);assert.equal(options[0].interval_seconds,60);assert.equal(options[1].interval_seconds,600);assert.ok(options[2].interval_seconds>=86400);
 for(const option of options){const card=applyProductRating(row,option.rating,at,'Asia/Tokyo').card;const seconds=card.scheduled_days?card.scheduled_days*86400:Math.round((card.due-at)/1000);assert.equal(option.interval_seconds,seconds);}
});

test('frequency changes future scheduling of existing cards without mutating them or the Again delay',()=>{
 const at=new Date('2026-11-26T12:00:00Z'),row={due:at.toISOString(),stability:30,difficulty:5,elapsed_days:30,scheduled_days:30,learning_steps:0,reps:12,lapses:2,state:2,last_review:'2026-10-27T12:00:00Z'},original=JSON.stringify(row);
 const options=[0.85,0.875,0.9,0.925,0.95],intervals=[];
 for(const request_retention of options){
  const config={time_zone:'Europe/London',again_delay_minutes:10,parameters:{enable_fuzz:false,request_retention}};
  const next=applyProductRating(row,3,at,config).card;intervals.push(next.scheduled_days);
  assert.equal(previewProductRatings(row,at,config)[1].interval_seconds,next.scheduled_days*86400);
  assert.equal(applyProductRating(row,1,at,config).card.due-at,10*60000);
 }
 for(let i=1;i<intervals.length;i++)assert.ok(intervals[i]<intervals[i-1]);
 assert.equal(JSON.stringify(row),original);
});
