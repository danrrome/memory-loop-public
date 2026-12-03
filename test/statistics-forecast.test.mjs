import test from "node:test";
import assert from "node:assert/strict";
import { statisticsForecast } from "../src/statistics.mjs";

test("forecast excludes unseen cards and keeps backlog separate from today's steps",()=>{
  const data={cards:[
    {state:0,due:"2026-09-01T00:00:00Z"},
    {state:2,due:"2026-10-01T00:00:00Z"},
    {state:1,due:"2026-10-02T10:00:00Z"},
    {state:1,due:"2026-10-02T20:00:00Z"},
    {state:2,due:"2026-10-03T23:00:00Z"},
    {state:2,due:"2027-01-01T00:00:00Z"},
  ]};
  const f=statisticsForecast(data,{now:"2026-10-02T12:00:00Z"});
  assert.equal(f.overdue,1);assert.equal(f.dueNow,2);assert.equal(f.today,2);
  assert.equal(f.days.find(d=>d.date==="2026-10-04").cards,1);
  assert.equal(f.beyond,1);assert.equal(f.days.length,30);
});

test("forecast days follow calendar dates across DST",()=>{
  const f=statisticsForecast({cards:[{state:2,due:"2026-10-26T00:00:00Z"}]},{now:"2026-10-24T12:00:00Z"});
  assert.equal(f.days[2].date,"2026-10-26");assert.equal(f.days[2].cards,1);
});
