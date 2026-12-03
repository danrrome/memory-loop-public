import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'note-queue-http-'));
process.env.SRS_DATA_DIR=dir;process.env.SRS_DATABASE_PATH=join(dir,'english-srs.sqlite');
const database=await import('../src/database.mjs');
const {db}=database;
database.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:'Card '+ord,front:'{{Word}}',back:'{{Word}}'}))});
const deck=database.createDeck('Queue test');
database.createNote(deck.id,{word:'existing',sentence:'An <b>existing</b> note.'});
const before=db.prepare('SELECT * FROM cards ORDER BY id').all();
const portServer=createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));
const port=portServer.address().port;await new Promise(r=>portServer.close(r));
const base='http://127.0.0.1:'+port;
let child;
async function start(){
  const env={...process.env,SRS_HOST:'127.0.0.1',SRS_PORT:String(port),SRS_PUBLIC_ORIGIN:base};
  delete env.SRS_DATABASE_PATH;delete env.OPENAI_API_KEY;delete env.PRODUCT_RUNTIME_DATABASE_URL;
  child=spawn(process.execPath,['--no-warnings',process.env.QUEUE_HTTP_SERVER||'server.mjs'],{cwd:resolve('.'),env,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
  for(let i=0;i<300;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}
  throw new Error('Server startup: '+output);
}
async function stop(){if(child?.exitCode===null){const done=once(child,'exit');child.kill('SIGTERM');await done;}}
await start();
test.after(async()=>{await stop();db.close();rmSync(dir,{recursive:true,force:true});});
const send=body=>fetch(base+'/api/note-jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

test('accepted jobs survive restart, normalize payloads, and leave cards untouched',async()=>{
  const requestId=randomUUID(),body={requestId,kind:'manual',payload:{deckId:deck.id,fields:{word:'rock & roll',sentence:'I like rock & roll.'},password:'DO NOT SAVE'}};
  const response=await send(body);assert.equal(response.status,202);
  const {job}=await response.json();assert.equal(job.status,'queued');
  const stored=db.prepare('SELECT payload_json FROM note_jobs WHERE id=?').get(job.id).payload_json;
  assert.doesNotMatch(stored,/DO NOT SAVE/);assert.match(stored,/rock & roll/);assert.doesNotMatch(stored,/&amp;/);
  assert.equal((await(await send(body)).json()).job.id,job.id);
  assert.equal((await send({...body,payload:{...body.payload,fields:{word:'changed'}}})).status,409);
  await stop();await start();
  const list=await(await fetch(base+'/api/note-jobs')).json();assert.equal(list.jobs[0].id,job.id);assert.equal(list.available,false);
  assert.deepEqual(db.prepare('SELECT * FROM cards ORDER BY id').all(),before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n,1);
});
test('invalid image or missing deck is rejected before any task or AI request',async()=>{
  for(const payload of [{deckId:deck.id,word:'test',imageDataUrl:'invalid'},{deckId:999999,word:'test',imageDataUrl:'data:image/png;base64,AA=='}])
    assert.equal((await send({requestId:randomUUID(),kind:'capture',payload})).status,400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM note_jobs').get().n,1);
});

test('real createNote savepoints and job receipt roll back together',async()=>{
  await stop();
  const {createNoteQueue}=await import('../src/note-queue.mjs');
  let fail=true;
  const queue=createNoteQueue({db,transaction:database.withDatabaseTransaction,prepare:async(kind,p)=>p,
    commit:p=>{const note=database.createNote(p.deckId,p.fields);if(fail)throw Error('receipt failed');return {noteId:note.id};}});
  try{
    queue.start();await queue.drain();
    assert.deepEqual(db.prepare('SELECT * FROM cards ORDER BY id').all(),before);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n,1);
    const job=queue.list().jobs[0];assert.equal(job.status,'failed');
    fail=false;queue.retry(job.id);await queue.drain();
    assert.equal(queue.get(job.id).status,'succeeded');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n,2);
    assert.deepEqual(db.prepare('SELECT * FROM cards ORDER BY id LIMIT ?').all(before.length),before);
  }finally{await queue.stop();}
});
