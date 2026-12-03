import test from "node:test";
import assert from "node:assert/strict";
import { statisticsActivity, readStatisticsData } from "../src/statistics.mjs";
import { DatabaseSync } from "node:sqlite";

test("answers, cards and notes stay distinct; first introduction uses the full history", () => {
  const data={events:[
    {card_id:1,note_id:1,occurred_at:"2026-09-20T12:00:00Z",rating:1,state_before:0},
    {card_id:1,note_id:1,occurred_at:"2026-10-02T10:00:00Z",rating:1,state_before:2},
    {card_id:1,note_id:1,occurred_at:"2026-10-02T10:10:00Z",rating:3,state_before:3},
    {card_id:2,note_id:1,occurred_at:"2026-10-02T11:00:00Z",rating:4,state_before:0},
  ]};
  const result=statisticsActivity(data,{period:7,now:"2026-10-02T12:00:00Z"});
  assert.deepEqual(result.today,{answers:3,cards:2,notes:1,again:1,introduced:1});
  assert.equal(result.daily.length,7);
  assert.equal(result.daily[0].answers,0);
  assert.equal(result.summary.activeDays,1);
});

test("parent scope includes children, history follows moved notes, deleted events stay in collection",()=>{
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE decks(id INTEGER,name TEXT); CREATE TABLE notes(id INTEGER,deck_id INTEGER,created_at TEXT);
    CREATE TABLE cards(id INTEGER,note_id INTEGER,state INTEGER,scheduled_days INTEGER,due TEXT,reps INTEGER);
    CREATE TABLE statistics_events(review_id INTEGER,card_id INTEGER,note_id INTEGER,occurred_at TEXT);
    INSERT INTO decks VALUES(1,'English'),(2,'English::Vocabulary'),(3,'English::IELTS'),(4,'Japanese');
    INSERT INTO notes VALUES(1,2,'2026-09-01'),(2,4,'2026-09-01');
    INSERT INTO statistics_events VALUES(1,1,1,'2026-09-02'),(2,2,2,'2026-09-02');`);
  assert.equal(readStatisticsData(db,{deckId:1}).events.length,1);
  db.exec("UPDATE notes SET deck_id=3 WHERE id=1");
  assert.equal(readStatisticsData(db,{deckId:2}).events.length,0);
  assert.equal(readStatisticsData(db,{deckId:3}).events.length,1);
  db.exec("DELETE FROM notes WHERE id=1");
  assert.equal(readStatisticsData(db,{deckId:3}).events.length,0);
  assert.equal(readStatisticsData(db).events.length,2);
  assert.throws(()=>readStatisticsData(db,{deckId:999}),/Колода/);db.close();
});
