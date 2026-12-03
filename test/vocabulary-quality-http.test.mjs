import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join,resolve}from'node:path';import{createServer}from'node:net';import{spawn}from'node:child_process';import{once}from'node:events';
const temporary=mkdtempSync(join(tmpdir(),'quality-http-'));process.env.SRS_DATA_DIR=temporary;const db=await import('../src/database.mjs?quality-http');db.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:'T'+ord,front:'{{Word}}',back:'{{MeaningRU}}'}))});const deck=db.createDeck('Quality HTTP');
const portServer=createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));
const env={...process.env,SRS_DATA_DIR:temporary,SRS_MEDIA_DIR:join(temporary,'media'),SRS_HOST:'127.0.0.1',SRS_PORT:String(port),SRS_PUBLIC_ORIGIN:'http://127.0.0.1:'+port,OPENAI_API_KEY:'test-only',OPENAI_MODEL:'gpt-test'};delete env.PRODUCT_RUNTIME_DATABASE_URL;delete env.SRS_DATABASE_PATH;
const child=spawn(process.execPath,['--no-warnings','--import',resolve('test/helpers/quality-api-provider.mjs'),process.env.QUALITY_HTTP_SERVER||'server.mjs'],{env,stdio:['ignore','pipe','pipe']});let log='';child.stdout.on('data',x=>log+=x);child.stderr.on('data',x=>log+=x);const base='http://127.0.0.1:'+port;let ready=false;for(let i=0;i<300;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}assert.ok(ready,log);
test.after(async()=>{if(child.exitCode===null){const done=once(child,'exit');child.kill('SIGTERM');await done;}db.db.close();rmSync(temporary,{recursive:true,force:true});});
const send=fields=>fetch(base+'/api/notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deckId:deck.id,fields})});
test('HTTP saves exactly reviewed definitions, not the stale fields from the form',async()=>{
 const response=await send({word:'pessimistic',sentence:'She is pessimistic.',meaning_ru:'Если кто-то pessimistic, это плохо.',meaning_en:'Old incorrect meaning.',extra:'Old unreviewed copy.'});const payload=await response.json();assert.equal(response.status,201,JSON.stringify(payload));const n=db.getNote(payload.note.id);assert.equal(n.meaning_ru,'Ожидающий плохого исхода.');assert.equal(n.meaning_en,'Expecting things to turn out badly.');assert.doesNotMatch(n.extra,/Old unreviewed/);assert.equal(JSON.parse(n.fields_json).QualityReview.status,'approved');assert.equal(db.listCards({deckId:deck.id}).length,4);
});
test('HTTP clarification leaves no half-created note or extra cards',async()=>{
 const before=db.db.prepare('SELECT count(*) n FROM notes').get().n,cardCount=db.db.prepare('SELECT count(*) n FROM cards').get().n;const response=await send({word:'ambiguous',sentence:'She is ambiguous.'});assert.equal(response.status,422);assert.match((await response.json()).error,/Уточните|уточните/);assert.equal(db.db.prepare('SELECT count(*) n FROM notes').get().n,before);assert.equal(db.db.prepare('SELECT count(*) n FROM cards').get().n,cardCount);
});

test('capture stores bounded automatic context with the four generated cards',async()=>{
 const context={version:1,time:12,source:'text-track',language:'en',cues:[{text:'She expects the worst.',start:8,end:10,relation:'previous'},{text:'She is pessimistic.',start:10,end:14,relation:'current'}]};
 const response=await fetch(base+'/api/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deckId:deck.id,word:'pessimistic',pageTitle:'Synthetic film',pageUrl:'https://film.example.org/watch',imageDataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBz0AAAAASUVORK5CYII=',subtitleContext:context})});
 const payload=await response.json();assert.equal(response.status,201,JSON.stringify(payload));assert.equal(payload.cardsCreated,4);const note=db.getNote(payload.note.id);assert.equal(JSON.parse(note.fields_json).SubtitleContext.cues[0].text,'She expects the worst.');assert.equal(db.listCards({deckId:deck.id}).filter(card=>card.note_id===note.id).length,4);
});


test('extension frame without visible subtitles is saved as inactive and never scheduled',async()=>{
 const before=db.db.prepare('SELECT count(*) n FROM cards').get().n;
 const response=await fetch(base+'/api/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deckId:deck.id,word:'pessimistic',pageTitle:'Synthetic film',imageDataUrl:'data:image/png;base64,Tk9fU1VCUw=='})});
 const result=await response.json();assert.equal(response.status,201,JSON.stringify(result));assert.equal(result.inactive,true);assert.equal(result.cardsCreated,0);
 assert.equal(db.db.prepare('SELECT count(*) n FROM cards').get().n,before);
 const list=await(await fetch(base+'/api/inactive-notes?deckId='+deck.id)).json();assert.ok(list.notes.some(n=>n.id===result.draftId));assert.match(list.notes.find(n=>n.id===result.draftId).reason,/субтитров/);
});


test('batch generation keeps the full reviewed fields and adds one shared image for four cards',async()=>{
 const create=await fetch(base+'/api/note-batches',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),deckId:deck.id,mode:'generate',style:'В стиле Наруто',words:['pessimistic']})});
 assert.equal(create.status,201);const {batch}=await create.json();
 const start=await fetch(base+'/api/note-batches/'+batch.id+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),sample:true})});assert.equal(start.status,202);
 let result;for(let i=0;i<300;i++){result=(await(await fetch(base+'/api/note-batches/'+batch.id)).json()).batch;if(result.ready===1||result.items[0].status==='error')break;await new Promise(r=>setTimeout(r,50));}
 assert.equal(result.ready,1,JSON.stringify(result));const note=db.getNote(result.items[0].noteId),fields=JSON.parse(note.fields_json);
 assert.equal(fields.QualityReview.status,'approved');assert.equal(fields.ImageGeneration.style,'В стиле Наруто');assert.match(note.image,/generated/);
 assert.equal(db.listCards({deckId:deck.id}).filter(c=>c.note_id===note.id).length,4);
});
