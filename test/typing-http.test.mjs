import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join,resolve}from'node:path';import{createServer}from'node:net';import{spawn}from'node:child_process';import{once}from'node:events';import{randomUUID}from'node:crypto';
const dir=mkdtempSync(join(tmpdir(),'typing-http-'));process.env.SRS_DATA_DIR=dir;const database=await import('../src/database.mjs?typing-http');
database.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:'T'+ord,front:'{{Word}}',back:'{{Word}}'}))});const deck=database.createDeck('Typing');
const ids=[];for(const word of ['go to','opt for']){const n=database.createNote(deck.id,{word,sentence:`We <b>${word}</b> this place.`,meaning_en:'A learning clue.'});ids.push(database.listCards({deckId:deck.id}).find(c=>c.note_id===n.id&&c.template_ord===3).id);}
database.db.prepare("UPDATE cards SET due='2099-01-01T00:00:00Z',state=2 WHERE template_ord!=3").run();database.db.close();
const portServer=createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));
const env={...process.env,SRS_PORT:String(port),SRS_HOST:'127.0.0.1',SRS_DATA_DIR:dir};delete env.OPENAI_API_KEY;delete env.PRODUCT_RUNTIME_DATABASE_URL;
const child=spawn(process.execPath,['--no-warnings','server.mjs'],{cwd:resolve('.'),env,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
const base='http://127.0.0.1:'+port;let ready=false;for(let i=0;i<300;i++){try{const r=await fetch(base+'/api/health');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}assert.ok(ready,output);
test.after(async()=>{const done=once(child,'exit');child.kill('SIGTERM');await done;rmSync(dir,{recursive:true,force:true});});
const get=async id=>(await(await fetch(base+'/api/cards/'+id)).json()).card;
const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

test('older clients keep their compatible queue until the page is refreshed',async()=>{
  const old=await(await fetch(base+'/api/study/next?deckId='+deck.id)).json();assert.equal(old.card,null);
  const updated=await(await fetch(base+'/api/study/next?deckId='+deck.id+'&typing=1')).json();assert.equal(updated.card.templateOrd,3);assert.ok(updated.card.typing);
});

test('HTTP cannot bypass typing through the ordinary rating endpoint; wrong answers stay on the card',async()=>{
 const card=await get(ids[0]);assert.deepEqual(card.typing.groups,[[null,null],[null,null]]);assert.doesNotMatch(card.fields.TypingSentence,/go to/);
 let r=await post(`/api/cards/${card.id}/review`,{rating:4});assert.equal(r.status,409);
 r=await post(`/api/cards/${card.id}/type-answer`,{answer:'goxo',giveUp:false,version:card.typing.version,requestId:randomUUID()});assert.equal(r.status,200);assert.equal((await r.json()).recorded,false);assert.equal((await get(card.id)).scheduling.reps,0);
 const body={answer:'GO TO',giveUp:false,version:card.typing.version,requestId:randomUUID()};const responses=await Promise.all([post(`/api/cards/${card.id}/type-answer`,body),post(`/api/cards/${card.id}/type-answer`,body)]);assert.deepEqual(await responses[0].json(),await responses[1].json());assert.equal((await get(card.id)).scheduling.reps,1);
});

test('HTTP not-knowing accepts an empty answer and immediately saves the red rating',async()=>{
 const card=await get(ids[1]);const r=await post(`/api/cards/${card.id}/type-answer`,{giveUp:true,answer:'',version:card.typing.version,requestId:randomUUID()});assert.equal(r.status,200);const result=await r.json();assert.equal(result.rating,1);assert.equal(result.answer,'opt for');assert.equal((await get(card.id)).scheduling.reps,1);
});
