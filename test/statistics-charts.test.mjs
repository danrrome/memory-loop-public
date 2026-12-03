import test from "node:test";
import assert from "node:assert/strict";
import { donutChart,barChart,retentionLine,groupStatisticsDays } from "../public/statistics-charts.js";

test("charts retain accessible numbers and escape labels",()=>{
  const ring=donutChart([{key:"new",label:'<img src=x onerror=bad>',count:0}]);
  assert.doesNotMatch(ring,/NaN|Infinity|<img/);assert.match(ring,/&lt;img/);assert.match(ring,/role="img"/);
  const bars=barChart([{date:"2026-10-02",review:3}],[{key:"review",label:"Повтор"}]);
  assert.match(bars,/aria-label="2026-10-02: Повтор 3"/);assert.match(bars,/type="button"/);
});

test("aggregation preserves counts and retention gaps have no invented zero points",()=>{
  const grouped=groupStatisticsDays(Array.from({length:30},(_,i)=>({date:`d${i}`,answers:1})),7,["answers"]);
  assert.equal(grouped.reduce((s,r)=>s+r.answers,0),30);assert.ok(grouped.length<=7);
  const line=retentionLine([{date:"a",passed:1,total:1},{date:"b",passed:0,total:0},{date:"c",passed:0,total:1}]);
  assert.equal((line.match(/<polyline/g)||[]).length,2);
  assert.match(line,/1 из 1/);assert.match(line,/0 из 1/);
});
