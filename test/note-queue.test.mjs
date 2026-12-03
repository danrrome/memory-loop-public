import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createNoteQueue} from '../src/note-queue.mjs';

function fixture(options={}) {
  const dir=mkdtempSync(join(tmpdir(),'note-queue-'));
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE saved_notes(id INTEGER PRIMARY KEY, word TEXT)');
  const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
  const commit=p=>{const r=db.prepare('INSERT INTO saved_notes(word) VALUES(?)').run(p.word);return {noteId:Number(r.lastInsertRowid),word:p.word};};
  const build=()=>createNoteQueue({db,transaction,prepare:async(kind,p)=>p,commit,...options});
  const queue=build();
  return {db,queue,build,async close(){await queue.stop();db.close();rmSync(dir,{recursive:true,force:true});}};
}
const payload=word=>({deckId:1,word});

test('persisted FIFO jobs run sequentially; a repeated delivery never adds a second note',async()=>{
  let active=0,peak=0;const order=[];
  const f=fixture({prepare:async(kind,p)=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));order.push(p.word);active--;return p;}});
  try{
    const key=randomUUID(),first=f.queue.enqueue(key,'manual',payload('first'));
    assert.equal(f.queue.enqueue(key,'manual',payload('first')).id,first.id);
    assert.throws(()=>f.queue.enqueue(key,'manual',payload('other')),e=>e.statusCode===409);
    f.queue.enqueue(randomUUID(),'manual',payload('second'));
    f.queue.start();await f.queue.drain();
    assert.deepEqual(order,['first','second']);assert.equal(peak,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM saved_notes').get().n,2);
    assert.equal(f.queue.get(first.id).status,'succeeded');
    assert.equal(f.db.prepare('SELECT payload_json FROM note_jobs WHERE id=?').get(first.id).payload_json,'{}');
    assert.equal(f.queue.enqueue(key,'manual',payload('first')).result.noteId,1);
  }finally{await f.close();}
});

test('failed completion rolls back note and can be retried without exposing provider details',async()=>{
  const f=fixture();
  try{
    f.db.exec("CREATE TRIGGER fail_receipt BEFORE UPDATE OF result_json ON note_jobs WHEN NEW.status='succeeded' BEGIN SELECT RAISE(FAIL,'private provider details'); END");
    const job=f.queue.enqueue(randomUUID(),'manual',payload('rollback'));
    f.queue.start();await f.queue.drain();
    assert.equal(f.queue.get(job.id).status,'failed');
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM saved_notes').get().n,0);
    assert.doesNotMatch(f.queue.get(job.id).message,/private/);
    f.db.exec('DROP TRIGGER fail_receipt');f.queue.retry(job.id);await f.queue.drain();
    assert.equal(f.queue.get(job.id).status,'succeeded');
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM saved_notes').get().n,1);
  }finally{await f.close();}
});

test('startup restores waiting jobs but requires manual retry of interrupted paid work',async()=>{
  const f=fixture();
  try{
    const interrupted=f.queue.enqueue(randomUUID(),'manual',payload('interrupted'));
    const waiting=f.queue.enqueue(randomUUID(),'manual',payload('waiting'));
    f.db.prepare("UPDATE note_jobs SET status='processing' WHERE id=?").run(interrupted.id);
    const restarted=f.build();restarted.start();await restarted.drain();await restarted.stop();
    assert.equal(restarted.get(waiting.id).status,'succeeded');
    assert.equal(restarted.get(interrupted.id).errorCode,'INTERRUPTED');
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM saved_notes').get().n,1);
  }finally{await f.close();}
});

test('credit exhaustion pauses the durable queue and no later job calls the provider',async()=>{
  let calls=0,fail=true;
  const f=fixture({prepare:async(kind,p)=>{calls++;if(fail)throw Object.assign(new Error('secret'),{code:'VOCABULARY_PROVIDER_CREDITS'});return p;}});
  try{
    const one=f.queue.enqueue(randomUUID(),'manual',payload('first'));
    const two=f.queue.enqueue(randomUUID(),'manual',payload('second'));
    f.queue.start();await f.queue.drain();await f.queue.drain();
    assert.equal(calls,1);assert.equal(f.queue.list().paused,true);
    assert.equal(f.queue.get(one.id).errorCode,'CREDITS');assert.equal(f.queue.get(two.id).status,'queued');
    await f.queue.stop();const restarted=f.build();restarted.start();await restarted.drain();assert.equal(calls,1);
    fail=false;restarted.retry(one.id);await restarted.drain();await restarted.stop();
    assert.equal(calls,3);assert.equal(restarted.list().paused,false);
  }finally{await f.close();}
});

test('capacity bounds pending data and discard cannot delete a completed note',async()=>{
  const f=fixture();
  try{
    const jobs=Array.from({length:30},(_,i)=>f.queue.enqueue(randomUUID(),'manual',payload('word'+i)));
    assert.throws(()=>f.queue.enqueue(randomUUID(),'manual',payload('overflow')),e=>e.statusCode===429);
    assert.throws(()=>f.queue.discard(jobs[0].id),e=>e.statusCode===409);
    f.db.prepare("UPDATE note_jobs SET status='failed' WHERE id=?").run(jobs[0].id);
    f.queue.discard(jobs[0].id);assert.equal(f.queue.get(jobs[0].id),null);
    f.queue.enqueue(randomUUID(),'manual',payload('replacement'));
  }finally{await f.close();}
});

test('completed titles decode stored HTML entities for text clients and replay',async()=>{
  const f=fixture({commit:()=>({noteId:7,word:'someone&#39;s bread &amp; butter'})});
  try{
    const key=randomUUID(),job=f.queue.enqueue(key,'manual',payload('bread and butter'));
    f.queue.start();await f.queue.drain();
    assert.equal(f.queue.get(job.id).result.word,"someone's bread & butter");
    assert.equal(f.queue.enqueue(key,'manual',payload('bread and butter')).result.word,"someone's bread & butter");
  }finally{await f.close();}
});
