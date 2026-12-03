import test from "node:test";
import assert from "node:assert/strict";
import { statisticsActivity, statisticsCollection } from "../src/statistics.mjs";

test("composition uses current interval; creation and first introduction are different",()=>{
  const data={notes:[{id:1,created_at:"2026-09-01T12:00:00Z"}],events:[
    {note_id:1,card_id:1,occurred_at:"2026-10-02T12:00:00Z",rating:3,state_before:0},
  ],cards:[{state:0},{state:1},{state:2,scheduled_days:20},{state:2,scheduled_days:21},{state:3}]};
  const activity=statisticsActivity(data,{period:"all",now:"2026-10-02T14:00:00Z"});
  const result=statisticsCollection(data,activity.range);
  assert.equal(activity.range.start,"2026-09-01");
  assert.equal(activity.today.introduced,1);
  assert.equal(result.added.at(-1).notes,0);
  assert.equal(result.added[0].notes,1);
  assert.deepEqual(result.collection.composition.map(c=>c.count),[1,1,1,1,1]);
  assert.equal(result.collection.startedNotes,1);
});

test("deleted material cannot inflate live collection coverage",()=>{
  const data={notes:[],cards:[],events:[{note_id:99,card_id:99,occurred_at:"2026-10-02",rating:4,state_before:2}]};
  const activity=statisticsActivity(data,{period:7,now:"2026-10-02"});
  assert.equal(activity.summary.answers,1);
  assert.equal(statisticsCollection(data,activity.range).collection.startedNotes,0);
});
