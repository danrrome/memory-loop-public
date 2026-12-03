import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join,resolve}from'node:path';import{createServer}from'node:net';import{spawn}from'node:child_process';import{once}from'node:events';import{randomUUID}from'node:crypto';
const dir=mkdtempSync(join(tmpdir(),'app-settings-http-'));process.env.SRS_DATA_DIR=dir;process.env.SRS_DATABASE_PATH=join(dir,'english-srs.sqlite');
const database=await import('../src/database.mjs?app-settings-http');const {db}=database;
database.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:'Card '+ord,front:'{{Word}}',back:'{{Word}}'}))});const deck=database.createDeck('Settings test');
const a=database.createNote(deck.id,{word:'alpha',sentence:'Say <b>alpha</b>.'}),b=database.createNote(deck.id,{word:'beta',sentence:'Say <b>beta</b>.'});
const normal=database.listCards({deckId:deck.id}).find(c=>c.note_id===a.id&&c.template_ord===0),typed=database.listCards({deckId:deck.id}).find(c=>c.note_id===b.id&&c.template_ord===3);
db.prepare("UPDATE cards SET due='2099-01-01T00:00:00Z'").run();db.prepare('UPDATE cards SET due=?,state=2,reps=10,stability=5,difficulty=5,scheduled_days=7,last_review=? WHERE id=?').run(new Date().toISOString(),new Date(Date.now()-2*86400000).toISOString(),normal.id);db.prepare('UPDATE cards SET due=? WHERE id=?').run(new Date().toISOString(),typed.id);
const portServer=createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));const base='http://127.0.0.1:'+port;
const env={...process.env,SRS_HOST:'127.0.0.1',SRS_PORT:String(port),SRS_PUBLIC_ORIGIN:base,SRS_DATA_DIR:dir};delete env.PRODUCT_RUNTIME_DATABASE_URL;delete env.SRS_DATABASE_PATH;
const child=spawn(process.execPath,['--no-warnings',process.env.SETTINGS_HTTP_SERVER||'server.mjs'],{cwd:resolve('.'),env,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);let ready=false;for(let i=0;i<300;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}assert.ok(ready,output);
test.after(async()=>{if(child.exitCode===null){const done=once(child,'exit');child.kill('SIGTERM');await done;}db.close();rmSync(dir,{recursive:true,force:true});});
const get=async path=>(await(await fetch(base+path)).json());
const put=minutes=>fetch(base+'/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({againDelayMinutes:minutes})});
const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

test('saved delay is shared with study preview and does not rewrite existing schedules',async()=>{
 assert.equal((await get('/api/settings')).settings.againDelayMinutes,1);const before=db.prepare('SELECT * FROM cards ORDER BY id').all();
 assert.equal((await put(7)).status,200);assert.equal((await get('/api/settings')).settings.againDelayMinutes,7);assert.deepEqual(db.prepare('SELECT * FROM cards ORDER BY id').all(),before);
 const next=await get('/api/study/next?deckId='+deck.id+'&typing=1');assert.equal(next.card.id,normal.id);assert.equal(next.ratings[1].interval,'7 мин');
 for(const value of [0,1441,1.5,'7'])assert.equal((await put(value)).status,400);
 assert.equal((await get('/api/settings')).settings.againDelayMinutes,7);
});
test('Again starts at the actual answer, even after a long-open question',async()=>{
 const start=Date.now();const response=await post(`/api/cards/${normal.id}/review`,{rating:1,reviewedAt:new Date(start-3600000).toISOString()});const finish=Date.now(),payload=await response.json();assert.equal(response.status,200,JSON.stringify(payload));
 const due=new Date(payload.card.due).getTime();assert.ok(due>=start+7*60000&&due<=finish+7*60000);assert.equal(payload.card.state,3);assert.equal(payload.card.reps,11);
});
test('typing give-up uses the same setting and replay preserves the original due',async()=>{
 const before=(await get('/api/cards/'+typed.id)).card;const body={answer:'',giveUp:true,requestId:randomUUID(),version:before.typing.version};const start=Date.now();const response=await post(`/api/cards/${typed.id}/type-answer`,body);const finish=Date.now(),result=await response.json();assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.rating,1);
 const card=database.getCard(typed.id),due=new Date(card.due).getTime();assert.ok(due>=start+7*60000&&due<=finish+7*60000);
 await put(12);const replay=await post(`/api/cards/${typed.id}/type-answer`,body);assert.deepEqual(await replay.json(),result);assert.equal(database.getCard(typed.id).due,card.due);assert.equal(database.getCard(typed.id).reps,1);
});
