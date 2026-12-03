import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { getStatistics, parseStatisticsQuery } from "../src/statistics.mjs";

test("statistics query rejects invalid periods and IDs",()=>{
  assert.deepEqual(parseStatisticsQuery(new URLSearchParams()),{period:"30",deckId:null});
  assert.deepEqual(parseStatisticsQuery(new URLSearchParams("period=all&deckId=2")),{period:"all",deckId:2});
  for(const query of ["period=-1","period=forever","deckId=0","deckId=1e2","deckId=bad","deckId=9007199254740992"]){
    assert.throws(()=>parseStatisticsQuery(new URLSearchParams(query)),RangeError);
  }
});

test("statistics response is read-only and excludes personal content and excluded metrics",()=>{
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE decks(id INTEGER,name TEXT);
    CREATE TABLE notes(id INTEGER,deck_id INTEGER,created_at TEXT);
    CREATE TABLE cards(id INTEGER,note_id INTEGER,state INTEGER,scheduled_days INTEGER,due TEXT,reps INTEGER);
    CREATE TABLE statistics_events(review_id INTEGER,card_id INTEGER,note_id INTEGER,occurred_at TEXT,rating INTEGER,state_before INTEGER,scheduled_days_before INTEGER);
    INSERT INTO decks VALUES(1,'Sample'); INSERT INTO notes VALUES(1,1,'2026-09-01T12:00:00Z');
    INSERT INTO cards VALUES(1,1,2,30,'2026-10-03T00:00:00Z',2);
    INSERT INTO statistics_events VALUES(1,1,1,'2026-10-02T12:00:00Z',4,2,10);`);
  const before=db.prepare("SELECT * FROM cards").all();
  const r=getStatistics(db,{now:"2026-10-02T14:00:00Z"});
  assert.equal(r.today.answers,1);assert.equal(r.recall.young.total,1);
  assert.equal(r.collection.composition.find(c=>c.key==="mature").count,1);
  assert.equal(r.forecast.days[1].cards,1);
  assert.deepEqual(db.prepare("SELECT * FROM cards").all(),before);
  assert.doesNotMatch(JSON.stringify(r),/stability|difficulty|retrievability|time_ms|last_review|card_id|note_id/);
  db.close();
});
