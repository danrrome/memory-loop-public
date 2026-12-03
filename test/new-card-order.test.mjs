import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
const scratch=mkdtempSync(resolve(tmpdir(),"memory-loop-new-order-"));
process.env.SRS_DATA_DIR=scratch;
const database=await import(`../src/database.mjs?new-order=${Date.now()}`);
test.after(()=>{database.db.close();rmSync(scratch,{recursive:true,force:true});});

test("новые карточки перемешаны даже с разными due; чтение очереди не меняет прогресс",()=>{
  database.replaceTemplates({css:"",templates:[0,1,2].map(ord=>({ord,name:`T${ord}`,front:"{{Word}}",back:"{{Word}}"}))});
  const deck=database.createDeck("Random test");
  for(let i=0;i<12;i++)database.createNote(deck.id,{word:`word-${i}`});
  database.db.prepare("UPDATE cards SET due=strftime('%Y-%m-%dT%H:%M:%fZ','2020-01-01',id||' seconds')").run();
  const before=database.db.prepare("SELECT * FROM cards ORDER BY id").all();
  const selected=new Set();
  for(let i=0;i<40;i++)selected.add(database.nextDueCard(deck.id,new Date()).id);
  assert.ok(selected.size>1,`выдаётся только ${[...selected]}`);
  assert.deepEqual(database.db.prepare("SELECT * FROM cards ORDER BY id").all(),before);
  assert.equal(database.db.prepare("SELECT COUNT(*) AS n FROM review_log").get().n,0);
  const [learning,review]=before;
  database.db.prepare("UPDATE cards SET state=1,due='2020-01-01T00:00:00.000Z' WHERE id=?").run(learning.id);
  database.db.prepare("UPDATE cards SET state=2,due='2019-01-01T00:00:00.000Z' WHERE id=?").run(review.id);
  for(let i=0;i<8;i++)assert.equal(database.nextDueCard(deck.id,new Date()).id,learning.id);
  database.db.prepare("UPDATE cards SET due='2099-01-01T00:00:00.000Z' WHERE id=?").run(learning.id);
  for(let i=0;i<8;i++)assert.equal(database.nextDueCard(deck.id,new Date()).id,review.id);
});
