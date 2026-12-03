import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const dir=mkdtempSync(join(tmpdir(),'note-batches-'));
process.env.SRS_DATA_DIR=dir;process.env.SRS_DATABASE_PATH=join(dir,'english-srs.sqlite');
const database=await import('../src/database.mjs');
const {createNoteBatches}=await import('../src/note-batches.mjs');
const {createNoteQueue}=await import('../src/note-queue.mjs');
const {db}=database;
// Эта серия проверяет состояния и транзакции на искусственных данных.
// Файловое восстановление с обычным режимом SQLite проверяет HTTP-серия.
db.exec('PRAGMA synchronous=OFF');
database.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:'T'+ord,front:'{{Word}}',back:'{{Word}}'}))});
const deck=database.createDeck('Batches'),existing=database.createNote(deck.id,{word:'existing',sentence:'An <b>existing</b> note.'});
const oldCards=db.prepare('SELECT * FROM cards WHERE note_id=? ORDER BY id').all(existing.id);
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBz0AAAAASUVORK5CYII=';
let service,prepareCalls=0,generated=0,failWord='',credits=false;
const queue=createNoteQueue({db,transaction:database.withDatabaseTransaction,
  prepare:(kind,p)=>service.process(p),commit:p=>p});
service=createNoteBatches({queue,commitNote:p=>({note:database.createNote(p.deckId,p.fields),cardsCreated:4}),prepareNote:async(kind,p)=>{
  prepareCalls++;const word=p.word||p.fields.word;
  return {deckId:p.deckId,fields:{word,meaning_en:'A test object.',meaning_ru:'Предмет.',sentence:`A <b>${word}</b> appears.`,fields_json:'{}'}};
},recognize:async()=>'',match:async()=>[],interpret:async style=>'Art direction: '+style,
generate:async({fields,style,nonce})=>{
  generated++;
  if(fields.word===failWord){if(credits)throw Object.assign(Error('quota'),{code:'insufficient_quota'});throw Error('generation failure');}
  return {image:`<img src="generated/${randomUUID()}.png">`,relativePath:`generated/${randomUUID()}.png`,metadata:{style,nonce}};
}});
queue.start();
test.after(async()=>{await queue.stop();db.close();rmSync(dir,{recursive:true,force:true});});

test('100 words: sample3 then continue preserves the first3 and never recreates cards',async()=>{
  const requestId=randomUUID(),body={requestId,deckId:deck.id,mode:'generate',style:'аниме Наруто',words:Array.from({length:100},(_,i)=>'sample'+i)};
  const b=service.create(body);assert.equal(service.create(body).id,b.id);
  assert.throws(()=>service.create({...body,words:['changed']}),e=>e.statusCode===409);
  const operation=randomUUID();service.start(b.id,{requestId:operation,sample:true});await queue.drain();
  let v=service.view(b.id);assert.equal(v.ready,3);assert.equal(v.status,'sample_done');
  const first=v.items.slice(0,3).map(i=>i.noteId),calls=prepareCalls;
  // Старый запрос после успеха возвращает ту же операцию.
  service.start(b.id,{requestId:operation,sample:true});assert.equal(prepareCalls,calls);
  service.start(b.id,{requestId:randomUUID()});await queue.drain();v=service.view(b.id);
  assert.equal(v.ready,100);assert.deepEqual(v.items.slice(0,3).map(i=>i.noteId),first);
  assert.equal(prepareCalls-calls,97);
  assert.equal(db.prepare('SELECT count(*) n FROM cards WHERE note_id IN (SELECT note_id FROM note_batch_items WHERE batch_id=?)').get(b.id).n,400);
});
test('partial success survives a failed image; retry uses prepared text and skips successes',async()=>{
  const b=service.create({requestId:randomUUID(),deckId:deck.id,mode:'generate',style:'ренессанс',words:['success one','failure word','success two']});
  failWord='failure word';service.start(b.id,{requestId:randomUUID()});await queue.drain();
  const before=service.view(b.id);assert.equal(before.ready,2);assert.equal(before.items[1].status,'error');
  const ids=before.items.map(i=>i.noteId),calls=prepareCalls;
  failWord='';service.start(b.id,{requestId:randomUUID()});await queue.drain();const after=service.view(b.id);
  assert.equal(after.ready,3);assert.equal(prepareCalls,calls);assert.equal(after.items[0].noteId,ids[0]);assert.equal(after.items[2].noteId,ids[2]);
});
test('regeneration updates images only; failed replacements retain old images and progress',async()=>{
  const b=service.view(service.list().find(b=>b.style==='ренессанс').id),first=b.items[0],second=b.items[1];
  const noteBefore=database.getNote(first.noteId),cards=db.prepare('SELECT * FROM cards WHERE note_id=? ORDER BY id').all(first.noteId),oldSecond=database.getNote(second.noteId).image;
  failWord=second.word;const calls=prepareCalls;
  service.start(b.id,{requestId:randomUUID(),regenerateIds:[first.id,second.id],style:'как картина «Три богатыря»'});await queue.drain();
  const after=database.getNote(first.noteId);assert.notEqual(after.image,noteBefore.image);
  for(const key of ['word','meaning_en','meaning_ru','sentence','extra','audio'])assert.equal(after[key],noteBefore[key]);
  assert.deepEqual(db.prepare('SELECT * FROM cards WHERE note_id=? ORDER BY id').all(first.noteId),cards);
  assert.equal(database.getNote(second.noteId).image,oldSecond);assert.equal(prepareCalls,calls);failWord='';
});
test('credits preserve partial results and pause the queue until explicit retry',async()=>{
  const b=service.create({requestId:randomUUID(),deckId:deck.id,mode:'generate',style:'фотореализм',words:['before quota','quota word','after quota']});
  failWord='quota word';credits=true;const {job}=service.start(b.id,{requestId:randomUUID()});await queue.drain();
  assert.equal(service.view(b.id).ready,1);assert.equal(queue.get(job.id).errorCode,'CREDITS');assert.equal(queue.list().paused,true);
  const calls=prepareCalls;await queue.drain();assert.equal(prepareCalls,calls);
  failWord='';credits=false;queue.retry(job.id);await queue.drain();assert.equal(service.view(b.id).ready,3);
});
test('uploads are idempotent; absent subtitles produce red drafts without scheduling cards',async()=>{
  const b=service.create({requestId:randomUUID(),deckId:deck.id,mode:'upload',words:['no caption'],imageCount:1});
  const uploadId=randomUUID(),r=service.upload(b.id,{uploadId,imageDataUrl:png});assert.equal(service.upload(b.id,{uploadId,imageDataUrl:png}).id,r.id);
  const before=db.prepare('SELECT count(*) n FROM cards').get().n;
  service.start(b.id,{requestId:randomUUID()});await queue.drain();
  const view=service.view(b.id);assert.equal(view.items[0].status,'inactive');assert.equal(view.items[0].noteId,null);
  assert.equal(db.prepare('SELECT count(*) n FROM cards').get().n,before);
  assert.ok(db.prepare('SELECT 1 FROM inactive_notes WHERE word=? AND resolved_note_id IS NULL').get('no caption'));
  assert.deepEqual(db.prepare('SELECT * FROM cards WHERE note_id=? ORDER BY id').all(existing.id),oldCards);
});

test('subtitle evidence associates words with frames rather than their upload order',async()=>{
  await queue.stop();
  let index=0,matchingService;
  const q=createNoteQueue({db,transaction:database.withDatabaseTransaction,prepare:(kind,p)=>matchingService.process(p),commit:p=>p});
  matchingService=createNoteBatches({queue:q,commitNote:p=>({note:database.createNote(p.deckId,p.fields),cardsCreated:4}),recognize:async()=>['She is calm.','He is sullen.','They are eager.'][index++],
    match:async(words,images)=>words.map(w=>({item_id:w.item_id,image_id:images.find(i=>i.subtitle.includes(w.word)).image_id,quote:images.find(i=>i.subtitle.includes(w.word)).subtitle})),
    prepareNote:async(kind,p)=>({deckId:p.deckId,fields:{word:p.word,sentence:`They are <b>${p.word}</b>.`}})});
  const b=matchingService.create({requestId:randomUUID(),deckId:deck.id,mode:'upload',words:['eager','calm','sullen'],imageCount:3});
  const frames=Array.from({length:3},()=>matchingService.upload(b.id,{uploadId:randomUUID(),imageDataUrl:png}).id);
  try{q.start();matchingService.start(b.id,{requestId:randomUUID()});await q.drain();
    assert.equal(matchingService.view(b.id).ready,3);
    const rows=db.prepare('SELECT image_id FROM note_batch_items WHERE batch_id=? ORDER BY ordinal').all(b.id);
    assert.deepEqual(rows.map(r=>r.image_id),[frames[2],frames[0],frames[1]]);
  }finally{await q.stop();}
});
