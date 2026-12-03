import test from "node:test";
import assert from "node:assert/strict";
import { statisticsRecall } from "../src/statistics.mjs";
import { statisticsRange } from "../src/statistics-dates.mjs";
const range=statisticsRange({period:7,now:"2026-10-02"});
const event=(card_id,rating,state_before,scheduled_days_before)=>({card_id,rating,state_before,scheduled_days_before,date:"2026-10-02"});

test("again followed by intraday success does not inflate recall; maturity uses old interval",()=>{
  const r=statisticsRecall([event(1,1,2,10),event(1,3,3,0),event(1,4,2,10),event(2,4,2,21),event(3,4,0,0)],range);
  assert.equal(r.recall.total,2);assert.equal(r.recall.percent,50);
  assert.equal(r.recall.young.percent,0);assert.equal(r.recall.mature.percent,100);
  assert.equal(r.ratings.reduce((s,r)=>s+r.count,0),5);
  assert.equal(r.ratings.some(r=>r.rating===2),false);
});

test("empty recall is unknown rather than zero or perfect, and unknown old intervals stay explicit",()=>{
  const empty=statisticsRecall([],range);assert.equal(empty.recall.percent,null);
  assert.equal(empty.recall.mature.total,0);
  const r=statisticsRecall([event(1,2,2,null)],range);
  assert.equal(r.recall.unknown.total,1);assert.equal(r.recall.young.total,0);
  assert.equal(r.recall.percent,100);assert.equal(r.ratings.find(r=>r.rating===2).count,1);
});
