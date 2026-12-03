import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {db as defaultDb,MEDIA_DIR,getDeck,getNote,templateCount,withDatabaseTransaction} from './database.mjs';
import {normalizeNoteJob,prepareNoteCreation,commitNoteCreation} from './note-creation.mjs';
import {createInactiveNote,resolveInactiveNote} from './inactive-notes.mjs';
import {readSubtitle,matchSubtitles,interpretImageStyle,generateVocabularyImage,imageDataFromFile} from './note-media-ai.mjs';
import {isCreditExhausted} from './vocabulary-quality.mjs';
import {plainTypingText} from './typing-card.mjs';

// Пакет — один элемент очереди, но каждый результат фиксируется отдельно.
// После обрыва повтор пропускает готовые notes и повторно не оплачивает
// сохранённый разбор/готовое изображение.
export function createNoteBatches({queue,db=defaultDb,mediaDirectory=MEDIA_DIR,transaction=withDatabaseTransaction,
  prepareNote=prepareNoteCreation,commitNote=commitNoteCreation,recognize=readSubtitle,match=matchSubtitles,
  interpret=interpretImageStyle,generate=generateVocabularyImage,shouldStop=()=>false}={}) {
  transaction(()=>db.exec(`CREATE TABLE IF NOT EXISTS note_batches (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, deck_id INTEGER NOT NULL,
    mode TEXT NOT NULL, style TEXT NOT NULL, expected_images INTEGER NOT NULL, status TEXT NOT NULL,
    direction TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS note_batch_images (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, upload_id TEXT NOT NULL, digest TEXT NOT NULL,
    path TEXT NOT NULL, bytes INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'uploaded',
    subtitle TEXT NOT NULL DEFAULT '', UNIQUE(batch_id,upload_id)
  );
  CREATE TABLE IF NOT EXISTS note_batch_items (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, ordinal INTEGER NOT NULL, word TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting', resolved_word TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', note_id INTEGER,
    image_id TEXT, image_path TEXT NOT NULL DEFAULT '', prepared_json TEXT,
    image_json TEXT, draft_id TEXT, regen_state TEXT NOT NULL DEFAULT '', regen_operation TEXT NOT NULL DEFAULT '', regen_target TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS note_batch_items_batch_idx ON note_batch_items(batch_id,ordinal);
  CREATE TABLE IF NOT EXISTS note_batch_operations (request_id TEXT PRIMARY KEY,batch_id TEXT NOT NULL,fingerprint TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS note_image_styles (style TEXT PRIMARY KEY,direction TEXT NOT NULL);`));
  const checkpoint=()=>{if(shouldStop())throw Object.assign(Error('Batch interrupted'),{code:'NOTE_BATCH_INTERRUPTED'});};
  const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
  function batch(id){const b=db.prepare('SELECT * FROM note_batches WHERE id=?').get(id);if(!b)throw fail(404,'Добавление не найдено.');return b;}
  const items=id=>db.prepare('SELECT * FROM note_batch_items WHERE batch_id=? ORDER BY ordinal').all(id);
  const images=id=>db.prepare('SELECT * FROM note_batch_images WHERE batch_id=? ORDER BY rowid').all(id);
  function view(id){
    const b=batch(id),rows=db.prepare('SELECT id,word,resolved_word,status,reason,note_id,image_path,regen_state FROM note_batch_items WHERE batch_id=? ORDER BY ordinal').all(id);
    const latest=db.prepare("SELECT id FROM note_jobs WHERE kind='batch' AND (json_extract(payload_json,'$.batchId')=? OR json_extract(result_json,'$.batchId')=?) ORDER BY rowid DESC LIMIT 1").get(id,id);
    return {id:b.id,deckId:b.deck_id,mode:b.mode,style:b.style,status:b.status,createdAt:b.created_at,
      job:latest?queue.get(latest.id):null,expectedImages:b.expected_images,uploadedImages:images(id).length,readImages:images(id).filter(i=>i.status==='read').length,
      ready:rows.filter(r=>r.status==='ready').length,total:rows.length,
      items:rows.map(r=>({id:r.id,word:plainTypingText(r.resolved_word||r.word),status:r.status,reason:r.reason,noteId:r.note_id,
        image:r.image_path?'/media/'+r.image_path:'',regeneration:r.regen_state}))};
  }
  function create(input){
    const deckId=Number(input.deckId),mode=input.mode||'none',style=String(input.style||'').trim();
    if(!getDeck(deckId))throw new RangeError('Выбери колоду.');
    if(templateCount()!==3)throw fail(409,'Сначала настрой три основных шаблона карточек. Обработка ИИ не запускалась.');
    if(!['none','upload','generate'].includes(mode))throw new RangeError('Выбери способ изображения.');
    const words=(Array.isArray(input.words)?input.words:String(input.words||'').split(/\r?\n/)).map(w=>String(w).trim()).filter(Boolean);
    if(!words.length||words.length>100||words.some(w=>w.length>200))throw new RangeError('От 1 до 100 слов или выражений, каждое с новой строки (до 200 символов).');
    if(mode==='generate'&&(!style||style.length>2000))throw new RangeError('Опиши нужный стиль изображения.');
    const count=mode==='upload'?Number(input.imageCount):0;
    if(!Number.isInteger(count)||count<0||count>100||(mode==='upload'&&!count))throw new RangeError('Выбери от 1 до 100 изображений.');
    if(!/^[a-zA-Z0-9_-]{16,80}$/.test(input.requestId||''))throw new RangeError('Некорректный номер отправки.');
    const fingerprint=createHash('sha256').update(JSON.stringify({deckId,words,mode,style:mode==='generate'?style:'',count,repairDraftId:input.repairDraftId||null})).digest('hex');
    const previous=db.prepare('SELECT * FROM note_batches WHERE request_id=?').get(input.requestId);
    if(previous){if(previous.fingerprint!==fingerprint)throw fail(409,'Этот номер уже относится к другому списку.');return view(previous.id);}
    if(db.prepare("SELECT count(*) n FROM note_batches WHERE status NOT IN ('done','sample_done')").get().n>=5)throw fail(429,'Сначала заверши предыдущие добавления (до пяти одновременно).');
    const repair=input.repairDraftId||null;
    if(repair&&(words.length!==1||!db.prepare('SELECT 1 FROM inactive_notes WHERE id=? AND deck_id=? AND resolved_note_id IS NULL').get(repair,deckId)))throw new RangeError('Неактивная запись не найдена в этой колоде.');
    const id=randomUUID();
    transaction(()=>{
      db.prepare("INSERT INTO note_batches(id,request_id,fingerprint,deck_id,mode,style,expected_images,status,created_at) VALUES(?,?,?,?,?,?,?,'uploading',?)")
        .run(id,input.requestId,fingerprint,deckId,mode,mode==='generate'?style:'',count,new Date().toISOString());
      const insert=db.prepare('INSERT INTO note_batch_items(id,batch_id,ordinal,word) VALUES(?,?,?,?)');
      words.forEach((word,i)=>insert.run(randomUUID(),id,i,word));
      if(repair)db.prepare('UPDATE note_batch_items SET draft_id=? WHERE batch_id=?').run(repair,id);
    });return view(id);
  }
  function upload(id,{uploadId,imageDataUrl}){
    const b=batch(id);
    if(!/^[a-zA-Z0-9_-]{16,80}$/.test(uploadId||''))throw new RangeError('Некорректный номер файла.');
    const normalized=normalizeNoteJob('capture',{deckId:b.deck_id,word:'upload',imageDataUrl});
    const bytes=Buffer.from(normalized.imageDataUrl.split(',')[1],'base64'),digest=createHash('sha256').update(bytes).digest('hex');
    const previous=db.prepare('SELECT * FROM note_batch_images WHERE batch_id=? AND upload_id=?').get(id,uploadId);
    if(previous){if(previous.digest!==digest)throw fail(409,'Номер файла уже использован для другого изображения.');return {id:previous.id};}
    if(b.mode!=='upload'||b.status!=='uploading'||images(id).length>=b.expected_images)throw fail(409,'Пакет уже передан в обработку или все файлы приняты.');
    if(db.prepare('SELECT COALESCE(sum(bytes),0) n FROM note_batch_images WHERE batch_id=?').get(id).n+bytes.length>200*1024*1024)throw fail(413,'Общий размер файлов не должен превышать 200 МБ.');
    const imageId=randomUUID(),extension=normalized.imageDataUrl.startsWith('data:image/jpeg')?'jpg':normalized.imageDataUrl.startsWith('data:image/webp')?'webp':'png';
    const path=`batch-upload/${imageId}.${extension}`;mkdirSync(resolve(mediaDirectory,'batch-upload'),{recursive:true});
    writeFileSync(resolve(mediaDirectory,path),bytes,{flag:'wx'});
    db.prepare('INSERT INTO note_batch_images(id,batch_id,upload_id,digest,path,bytes) VALUES(?,?,?,?,?,?)').run(imageId,id,uploadId,digest,path,bytes.length);
    return {id:imageId};
  }
  function start(id,{requestId,sample=false,regenerateIds=null,style=null}={}){
    const b=batch(id),old=db.prepare('SELECT id FROM note_jobs WHERE request_id=?').get(requestId);
    const operationFingerprint=createHash('sha256').update(JSON.stringify({batchId:id,sample:Boolean(sample),regenerateIds,style})).digest('hex');
    const operation=db.prepare('SELECT * FROM note_batch_operations WHERE request_id=?').get(requestId);
    if(operation&&(operation.batch_id!==id||operation.fingerprint!==operationFingerprint))throw fail(409,'Номер запуска уже использован для других параметров.');
    if(old){const job=queue.get(old.id);if(job.deckId!==b.deck_id||!db.prepare('SELECT 1 FROM note_jobs WHERE id=? AND json_extract(payload_json,\'$.batchId\')=?').get(old.id,id)){
      // У успешного задания payload уже очищен. Идентификатор операции хранится
      // также в его результате, поэтому повтор после успеха остаётся безопасным.
      if(job.result?.batchId!==id)throw fail(409,'Номер отправки относится к другому пакету.');
    }return {job,batch:view(id)};}
    if(db.prepare("SELECT 1 FROM note_jobs WHERE kind='batch' AND status IN ('queued','processing') AND json_extract(payload_json,'$.batchId')=?").get(id))throw fail(409,'Этот пакет уже обрабатывается.');
    if(b.mode==='upload'&&images(id).length!==b.expected_images)throw fail(409,'Дождись загрузки всех выбранных кадров.');
    const selected=regenerateIds===null?null:regenerateIds;
    if(selected!==null&&(!Array.isArray(selected)||!selected.length||selected.length>100||b.mode!=='generate'||new Set(selected).size!==selected.length||selected.some(itemId=>!items(id).some(r=>r.id===itemId&&r.status==='ready'))))throw new RangeError('Выбери готовые сгенерированные изображения этого пакета.');
    const chosenStyle=String(style??b.style).trim();
    if(b.mode==='generate'&&(!chosenStyle||chosenStyle.length>2000))throw new RangeError('Опиши стиль изображения.');
    return transaction(()=>{
      db.prepare('INSERT OR IGNORE INTO note_batch_operations(request_id,batch_id,fingerprint) VALUES(?,?,?)').run(requestId,id,operationFingerprint);
      const job=queue.enqueue(requestId,'batch',{batchId:id,deckId:b.deck_id,word:`Список: ${items(id).length} слов`,limit:sample?3:100,selected,style:chosenStyle,operationId:requestId});
      db.prepare("UPDATE note_batches SET status='queued',style=? WHERE id=?").run(chosenStyle,id);
      if(selected)for(const itemId of selected)db.prepare('UPDATE note_batch_items SET regen_target=? WHERE id=?').run(requestId,itemId);
      return {job,batch:view(id)};
    });
  }
  async function direction(style){
    const cached=db.prepare('SELECT direction FROM note_image_styles WHERE style=?').get(style);
    if(cached)return cached.direction;
    const text=await interpret(style);db.prepare('INSERT OR REPLACE INTO note_image_styles(style,direction) VALUES(?,?)').run(style,text);return text;
  }
  function inactive(item,b,reason,path=''){
    transaction(()=>{
      const draftId=item.draft_id||createInactiveNote({deckId:b.deck_id,word:item.word,reason,image:path?`<img src="${path}">`:''}).draftId;
      db.prepare("UPDATE note_batch_items SET status='inactive',reason=?,draft_id=?,image_path=? WHERE id=?").run(reason,draftId,path,item.id);
    });
  }
  async function process(payload){
    const b=batch(payload.batchId);
    db.prepare("UPDATE note_batches SET status='processing' WHERE id=?").run(b.id);
    try{
      if(b.mode==='upload'){
        for(const image of images(b.id)){
          checkpoint();
          if(image.status==='read')continue;
          const subtitle=await recognize(imageDataFromFile(mediaDirectory,image.path));
          db.prepare("UPDATE note_batch_images SET status='read',subtitle=? WHERE id=?").run(subtitle,image.id);
        }
        const pending=items(b.id).filter(i=>i.status==='waiting');
        const readable=images(b.id).filter(i=>i.subtitle);
        checkpoint();
        const matches=pending.length&&readable.length?await match(pending.map(i=>({item_id:i.id,word:i.word})),readable.map(i=>({image_id:i.id,subtitle:i.subtitle}))):[];
        for(const item of pending){const matched=matches.find(m=>m.item_id===item.id),image=readable.find(i=>i.id===matched?.image_id);
          if(!image||!matched.quote||!image.subtitle.includes(matched.quote))inactive(item,b,'Нет кадра с читаемыми субтитрами и подтверждённым контекстом для этого слова.');
          else db.prepare("UPDATE note_batch_items SET image_id=?,image_path=?,status='matched' WHERE id=?").run(image.id,image.path,item.id);
        }
      }
      checkpoint();
      const art=b.mode==='generate'?await direction(payload.style):'';
      for(const initial of items(b.id)){
        checkpoint();
        if(payload.selected){if(!payload.selected.includes(initial.id))continue;}
        else if(initial.ordinal>=payload.limit||initial.status==='ready'||initial.status==='inactive')continue;
        let item=db.prepare('SELECT * FROM note_batch_items WHERE id=?').get(initial.id);
        try{
          if(payload.selected){
            if(item.regen_target&&item.regen_target!==payload.operationId)continue;
            if(item.regen_operation===payload.operationId&&item.regen_state==='ready')continue;
            db.prepare("UPDATE note_batch_items SET regen_state='processing',reason='' WHERE id=?").run(item.id);
            const note=getNote(item.note_id);if(!note)throw Error('Исходная заметка удалена.');
            const generated=await generate({fields:note,style:payload.style,direction:art,nonce:payload.operationId+item.id,mediaDirectory});
            transaction(()=>{
              const current=getNote(item.note_id);
              if(!current||['word','meaning_en','meaning_ru','sentence'].some(key=>current[key]!==note[key]))throw Error('Карточка изменилась во время генерации.');
              const custom=JSON.parse(current.fields_json||'{}');custom.ImageGeneration=generated.metadata;
              db.prepare('UPDATE notes SET image=?,fields_json=? WHERE id=?').run(generated.image,JSON.stringify(custom),item.note_id);
              db.prepare("UPDATE note_batch_items SET image_path=?,image_json=?,regen_state='ready',regen_operation=? WHERE id=?").run(generated.relativePath,JSON.stringify(generated.metadata),payload.operationId,item.id);
            });continue;
          }
          db.prepare("UPDATE note_batch_items SET status='processing',reason='' WHERE id=?").run(item.id);
          let prepared=item.prepared_json?JSON.parse(item.prepared_json):null;
          if(!prepared){
            if(b.mode==='upload'){
              const image=images(b.id).find(i=>i.id===item.image_id);
              prepared=await prepareNote('capture',{deckId:b.deck_id,word:item.word,imageDataUrl:imageDataFromFile(mediaDirectory,image.path),serverCaption:image.subtitle,serverImagePath:image.path,pageTitle:'Загруженный кадр фильма',pageUrl:''});
            }else prepared=await prepareNote('manual',{deckId:b.deck_id,fields:{word:item.word}});
            if(prepared.inactive){inactive(item,b,prepared.reason,item.image_path);continue;}
            db.prepare('UPDATE note_batch_items SET prepared_json=? WHERE id=?').run(JSON.stringify(prepared),item.id);
          }
          checkpoint();
          let generated=null;
          if(b.mode==='generate'){
            generated=await generate({fields:prepared.fields,style:payload.style,direction:art,nonce:item.id,mediaDirectory});
            prepared.fields.image=generated.image;const custom=JSON.parse(prepared.fields.fields_json||'{}');custom.ImageGeneration=generated.metadata;prepared.fields.fields_json=JSON.stringify(custom);
          }
          transaction(()=>{
            if(item.draft_id)prepared.repairDraftId=item.draft_id;
            const result=commitNote(prepared);
            if(result.inactive){inactive(item,b,result.reason,item.image_path);return;}
            db.prepare("UPDATE note_batch_items SET status='ready',note_id=?,resolved_word=?,reason='',image_path=?,image_json=? WHERE id=?").run(result.note.id,result.note.word,generated?.relativePath||item.image_path,generated?JSON.stringify(generated.metadata):null,item.id);
            if(item.draft_id)resolveInactiveNote(item.draft_id,result.note.id,b.deck_id);
          });
        }catch(error){
          if(isCreditExhausted(error)||error.code==='NOTE_BATCH_INTERRUPTED')throw error;
          const reason=error.code==='VOCABULARY_CONTEXT_REQUIRED'?'Недостаточно подтверждённого контекста.':'Не удалось завершить проверку или генерацию. Готовые карточки сохранены; повтори только ошибки.';
          if(payload.selected)db.prepare("UPDATE note_batch_items SET regen_state='error',reason=? WHERE id=?").run(reason,item.id);
          else db.prepare("UPDATE note_batch_items SET status='error',reason=? WHERE id=?").run(reason,item.id);
        }
      }
      db.prepare('UPDATE note_batches SET status=? WHERE id=?').run(payload.limit===3?'sample_done':'done',b.id);
      return {batchComplete:true,batchId:b.id,ready:view(b.id).ready};
    }catch(error){db.prepare("UPDATE note_batches SET status='paused' WHERE id=?").run(b.id);throw error;}
  }
  return {create,upload,start,view,process,list:()=>db.prepare("SELECT b.id,b.deck_id AS deckId,b.mode,b.style,b.status,b.created_at AS createdAt,count(i.id) AS total,sum(CASE WHEN i.status='ready' THEN 1 ELSE 0 END) AS ready FROM note_batches b LEFT JOIN note_batch_items i ON i.batch_id=b.id GROUP BY b.id ORDER BY b.created_at DESC LIMIT 20").all()};
}
