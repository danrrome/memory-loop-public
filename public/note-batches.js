const pendingKey='memory-loop-batch-transfer-1';
const labels={waiting:'Ожидает',matched:'Контекст найден',processing:'Создаётся',ready:'Готово — не добавляй заново',inactive:'Неактивна',error:'Ошибка — можно повторить'};
const html=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

export function createBatchView({root,request,getDecks,onReady=()=>{},onManual=()=>{}}){
  root.innerHTML=`<form class="batch-add-form"><label>Колода<select name="deckId" required></select></label>
    <label>Слова или выражения — каждое с новой строки<textarea name="words" rows="5" maxlength="20100" placeholder="sullen\nwatering can\ncreep over" required></textarea></label>
    <label>Изображения<select name="mode"><option value="none">Без изображения</option><option value="upload">Загрузить кадры / фотографии</option><option value="generate">Сгенерировать изображения</option></select></label>
    <label data-upload hidden>До 100 кадров с субтитрами<input type="file" name="images" accept="image/*" multiple><small>Порядок не важен: ИИ сопоставит слова с видимыми субтитрами. Без подтверждения запись останется неактивной.</small></label>
    <label data-style hidden>Стиль изображения<textarea name="style" rows="3" maxlength="2000" placeholder="В стиле аниме Наруто / ренессанса / картины «Три богатыря»"></textarea><small>Свободное описание. Изображения создаются через платный OpenAI API, по одному на слово.</small></label>
    <div class="batch-add-actions"><button type="submit" class="button button-primary" data-send>Добавить список</button><button type="button" class="button button-secondary" data-sample hidden>Сначала попробовать на 3 словах</button></div>
    <p data-transfer role="status"></p><button type="button" class="button button-secondary" data-resume hidden>Продолжить неподтверждённую отправку</button>
    <button type="button" class="back-button" data-manual>Заполнить поля одного слова вручную</button>
  </form>`;
  const form=root.querySelector('form'),words=form.elements.words,mode=form.elements.mode,style=form.elements.style,deck=form.elements.deckId;
  const message=root.querySelector('[data-transfer]'),resume=root.querySelector('[data-resume]');
  const dock=document.createElement('aside');dock.className='batch-dock';dock.hidden=true;dock.setAttribute('aria-label','Очередь изображений');
  dock.innerHTML=`<details open><summary><span data-progress>Добавление слов</span></summary><div class="batch-dock-controls"><select data-history aria-label="Добавление"></select><button type="button" data-all>Выбрать все</button></div><div class="batch-strip"></div><details data-regen-controls hidden><summary>Стиль и пересоздание</summary><label>Стиль для новых изображений<textarea data-new-style rows="2" maxlength="2000"></textarea></label><button type="button" data-regenerate>Пересоздать выбранные</button></details><div class="batch-dock-controls"><button type="button" data-run-resume hidden>Повторить неподтверждённый запуск</button><button type="button" data-continue>Продолжить оставшиеся</button><button type="button" data-retry>Повторить только ошибки</button></div><p data-dock-message role="status"></p></details>`;
  document.body.append(dock);
  const dialog=document.createElement('dialog');dialog.className='batch-image-dialog';dialog.innerHTML='<button type="button">Закрыть</button><h2></h2><img alt="Изображение карточки"><p></p>';document.body.append(dialog);
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  let storageDb,busy=false,selectedBatch=null,selected=new Set(),current=null,timer,loading=false,seenReady=new Map(),nextPollAt=0;
  let repairDraftId=null;
  let pendingRun=null;try{pendingRun=JSON.parse(localStorage.getItem('memory-loop-batch-run-1')||'null');if(pendingRun)selectedBatch=pendingRun.batchId;}catch{}
  let pending=null;try{pending=JSON.parse(localStorage.getItem(pendingKey)||'null');}catch{}
  resume.hidden=!pending;
  const count=()=>words.value.split(/\r?\n/).map(w=>w.trim()).filter(Boolean).length;
  function updateMode(){root.querySelector('[data-upload]').hidden=mode.value!=='upload';root.querySelector('[data-style]').hidden=mode.value!=='generate';root.querySelector('[data-sample]').hidden=mode.value!=='generate';style.required=mode.value==='generate';form.elements.images.required=mode.value==='upload';root.querySelector('[data-send]').textContent=`Добавить ${count()||''} ${mode.value==='generate'?'слов и создать изображения':'слов / выражений'}`;}
  mode.addEventListener('change',updateMode);words.addEventListener('input',updateMode);updateMode();
  root.querySelector('[data-manual]').onclick=onManual;
  async function database(){if(storageDb)return storageDb;storageDb=await new Promise((resolve,reject)=>{const r=indexedDB.open('memory-loop-batch-transfer',1);r.onupgradeneeded=()=>r.result.createObjectStore('images');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(Error('Не удалось сохранить кадры на устройстве.'));});return storageDb;}
  async function stored(operation,key,value){const db=await database();return new Promise((resolve,reject)=>{const tx=db.transaction('images',operation==='get'?'readonly':'readwrite'),s=tx.objectStore('images'),r=operation==='put'?s.put(value,key):operation==='get'?s.get(key):s.delete(key);tx.oncomplete=()=>resolve(r.result);tx.onerror=()=>reject(Error('Не удалось сохранить выбранные кадры.'));tx.onabort=tx.onerror;});}
  async function compress(file){
    const bitmap=await createImageBitmap(file);try{const scale=Math.min(1,2560/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Не удалось прочитать кадр.')),'image/jpeg',.94));}finally{bitmap.close();}
  }
  const dataUrl=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Не удалось прочитать сохранённый кадр.'));r.readAsDataURL(blob);});
  function savePending(){localStorage.setItem(pendingKey,JSON.stringify(pending));resume.hidden=false;}
  function lock(value){busy=value;for(const el of form.elements)el.disabled=value;resume.disabled=value;}
  async function deliver(){
    if(!pending||busy)return;lock(true);message.textContent='Подтверждаю приём добавления сервером…';
    try{
      if(!pending.batchId){const r=await request('/api/note-batches',{method:'POST',body:JSON.stringify(pending.body)});pending.batchId=r.batch.id;savePending();}
      for(const image of pending.images){
        if(pending.sent.includes(image.id))continue;
        const blob=await stored('get',image.id);if(!blob)throw Error('Исходный кадр отсутствует на устройстве. Не создавай повторно готовые записи; открой этот пакет.');
        await request(`/api/note-batches/${pending.batchId}/images`,{method:'POST',body:JSON.stringify({uploadId:image.id,imageDataUrl:await dataUrl(blob)})});
        pending.sent.push(image.id);savePending();await stored('delete',image.id);
        message.textContent=`Кадров принято сервером: ${pending.sent.length} / ${pending.images.length}. До завершения загрузки оставь приложение открытым.`;
      }
      const result=await request(`/api/note-batches/${pending.batchId}/start`,{method:'POST',body:JSON.stringify({requestId:pending.operationId,sample:pending.sample})});
      selectedBatch=result.batch.id;selected.clear();pending=null;repairDraftId=null;localStorage.removeItem(pendingKey);resume.hidden=true;
      message.textContent='Принято сервером. Теперь можно закрыть приложение — обработка продолжится. Готовые слова не нужно добавлять повторно.';
      words.value='';form.elements.images.value='';await refresh();
    }catch(e){if(e.status&&e.status<500&&e.status!==408&&!pending.batchId){for(const image of pending.images)await stored('delete',image.id).catch(()=>{});pending=null;localStorage.removeItem(pendingKey);}
      message.textContent=e.status?e.message:'Отправка прервалась. Нажми «Продолжить неподтверждённую отправку»: готовые задания не продублируются.';resume.hidden=!pending;}
    finally{lock(false);updateMode();}
  }
  async function submit(sample){
    if(busy)return;if(pending){message.textContent='Сначала продолжи предыдущую отправку.';return;}
    if(!form.reportValidity())return;
    const list=words.value.split(/\r?\n/).map(w=>w.trim()).filter(Boolean),files=mode.value==='upload'?[...form.elements.images.files]:[];
    if(!list.length||list.length>100||list.some(w=>w.length>200)||files.length>100){message.textContent='До 100 слов и 100 кадров за одно добавление.';return;}
    lock(true);const imageIds=[];let imageBytes=0;
    try{
      for(const [index,file] of files.entries()){message.textContent=`Подготавливаю кадр ${index+1} / ${files.length}…`;const blob=await compress(file);if(blob.size>12*1024*1024)throw Error('Кадр слишком большой (до 12 МБ после сжатия).');imageBytes+=blob.size;if(imageBytes>200*1024*1024)throw Error('Общий размер подготовленных кадров превышает 200 МБ. Выбери меньше файлов.');const id=crypto.randomUUID();await stored('put',id,blob);imageIds.push({id});}
      pending={body:{requestId:crypto.randomUUID(),deckId:Number(deck.value),words:list,mode:mode.value,style:style.value,imageCount:files.length,repairDraftId},images:imageIds,sent:[],operationId:crypto.randomUUID(),sample:Boolean(sample)};savePending();
    }catch(e){message.textContent=e.message;for(const image of imageIds)await stored('delete',image.id).catch(()=>{});pending=null;}
    finally{lock(false);}
    if(pending)await deliver();
  }
  form.addEventListener('submit',e=>{e.preventDefault();void submit(false);});root.querySelector('[data-sample]').onclick=()=>void submit(true);resume.onclick=()=>void deliver();
  async function run(options){
    if(!current)return;
    const msg=dock.querySelector('[data-dock-message]');
    if(pendingRun&&pendingRun.batchId!==current.id){selectedBatch=pendingRun.batchId;msg.textContent='Сначала подтверди предыдущий запуск — повтор не создаст новых изображений.';await refresh();return;}
    try{
      if(current.job?.status==='failed'&&!options.regenerateIds){await request(`/api/note-jobs/${current.job.id}/retry`,{method:'POST',body:'{}'});}
      else {
        if(!pendingRun){pendingRun={batchId:current.id,body:{requestId:crypto.randomUUID(),...options}};localStorage.setItem('memory-loop-batch-run-1',JSON.stringify(pendingRun));}
        await request(`/api/note-batches/${pendingRun.batchId}/start`,{method:'POST',body:JSON.stringify(pendingRun.body)});
        pendingRun=null;localStorage.removeItem('memory-loop-batch-run-1');
      }
      msg.textContent='Принято. Успешные результаты сохранены.';await refresh();
    }catch(e){if(e.status&&e.status<500&&e.status!==408){pendingRun=null;localStorage.removeItem('memory-loop-batch-run-1');}
      msg.textContent=e.status?e.message:'Не удалось подтвердить запуск. Обнови состояние пакета перед повтором.';}
  }
  dock.querySelector('[data-history]').onchange=e=>{selectedBatch=e.target.value;selected.clear();void refresh();};
  dock.querySelector('[data-all]').onclick=()=>{selected=new Set(current?.items.filter(i=>i.status==='ready').map(i=>i.id)||[]);render(current);};
  dock.querySelector('[data-regenerate]').onclick=()=>{if(selected.size)void run({regenerateIds:[...selected],style:dock.querySelector('[data-new-style]').value});};
  dock.querySelector('[data-continue]').onclick=()=>void run({style:dock.querySelector('[data-new-style]').value});
  dock.querySelector('[data-run-resume]').onclick=()=>void run({});
  dock.querySelector('[data-retry]').onclick=()=>{const ids=current.items.filter(i=>i.regeneration==='error').map(i=>i.id);void run(ids.length?{regenerateIds:ids,style:dock.querySelector('[data-new-style]').value}:{});};
  function render(batch){
    current=batch;if(!batch)return;
    dock.querySelector('[data-progress]').textContent=`Готово ${batch.ready} / ${batch.total} · ${batch.items.filter(i=>i.status==='inactive').length} неактивных${batch.job?.status==='failed'?' · обработка прервана':''}`;
    dock.querySelector('[data-run-resume]').hidden=!pendingRun;
    const area=dock.querySelector('.batch-strip');area.innerHTML=batch.items.map(item=>`<div class="batch-tile batch-tile-${item.status}">${batch.mode==='generate'&&item.status==='ready'?`<label><input type="checkbox" data-select="${item.id}" ${selected.has(item.id)?'checked':''}>Выбрать</label>`:''}<button type="button" data-image="${item.id}">${item.image?`<img loading="lazy" src="${html(item.image)}" alt="${html(item.word)}">`:'<span class="batch-placeholder">…</span>'}<strong>${html(item.word)}</strong><small>${html(item.regeneration==='processing'?'Новое изображение…':labels[item.status]||item.status)}</small></button>${item.reason?`<span title="${html(item.reason)}">${html(item.reason)}</span>`:''}</div>`).join('');
    area.querySelectorAll('[data-select]').forEach(el=>el.onchange=()=>{if(el.checked)selected.add(el.dataset.select);else selected.delete(el.dataset.select);dock.querySelector('[data-regenerate]').textContent=`Пересоздать выбранные (${selected.size})`;});
    area.querySelectorAll('[data-image]').forEach(el=>el.onclick=()=>{const item=batch.items.find(i=>i.id===el.dataset.image);dialog.querySelector('h2').textContent=item.word;const img=dialog.querySelector('img');img.hidden=!item.image;img.src=item.image||'';dialog.querySelector('p').textContent=item.reason||labels[item.status];dialog.showModal();});
    dock.querySelector('[data-regen-controls]').hidden=batch.mode!=='generate';dock.querySelector('[data-all]').hidden=batch.mode!=='generate';
    const styleInput=dock.querySelector('[data-new-style]');if(document.activeElement!==styleInput&&styleInput.dataset.batch!==batch.id){styleInput.value=batch.style;styleInput.dataset.batch=batch.id;}
    dock.querySelector('[data-regenerate]').textContent=`Пересоздать выбранные (${selected.size})`;
    const active=['queued','processing'].includes(batch.job?.status);
    for(const el of dock.querySelectorAll('button'))el.disabled=active;
    for(const el of area.querySelectorAll('[data-image]'))el.disabled=false;
    if(pendingRun)for(const name of ['regenerate','continue','retry'])dock.querySelector(`[data-${name}]`).disabled=true;
    dock.querySelector('[data-continue]').hidden=batch.items.every(i=>['ready','inactive'].includes(i.status))&&batch.job?.status!=='failed';
    dock.querySelector('[data-retry]').hidden=!batch.items.some(i=>i.status==='error'||i.regeneration==='error');
  }
  async function refresh(){
    if(loading||document.hidden)return;loading=true;
    try{
      const {batches}=await request('/api/note-batches',{cache:'no-store'});if(!batches.length)return;
      if(!selectedBatch||!batches.some(b=>b.id===selectedBatch))selectedBatch=batches[0].id;
      const history=dock.querySelector('[data-history]');history.innerHTML=batches.map(b=>`<option value="${b.id}" ${b.id===selectedBatch?'selected':''}>${html(new Date(b.createdAt).toLocaleDateString('ru'))} · ${b.total} слов · ${html(b.mode==='generate'?b.style:b.mode==='upload'?'Кадры':'Без фото')}</option>`).join('');
      const {batch:next}=await request(`/api/note-batches/${selectedBatch}`,{cache:'no-store'});render(next);
      const ready=new Map(batches.map(b=>[b.id,b.ready]));
      if([...ready].some(([id,count])=>count>(seenReady.get(id)||0)))onReady();seenReady=ready;
      nextPollAt=Date.now()+(['queued','processing'].includes(next.job?.status)?4000:15000);
      dock.dataset.hasBatches='true';dock.hidden=document.body.classList.contains('study-active');document.body.classList.toggle('has-batch-dock',!dock.hidden);
    }catch{dock.querySelector('[data-dock-message]').textContent='Не удалось обновить очередь. Подтверждённые результаты сохранены на сервере.';}
    finally{loading=false;}
  }
  return {open(deckId,options={}){root.hidden=false;deck.innerHTML=getDecks().map(d=>`<option value="${d.id}">${html(d.name.replaceAll('::',' → '))}</option>`).join('');if(deckId)deck.value=String(deckId);mode.value=options.mode||'none';words.value=options.word||'';repairDraftId=options.repairDraftId||null;updateMode();words.focus();},start(){void refresh();timer=setInterval(()=>{if(Date.now()>=nextPollAt)void refresh();},2000);},refresh,stop(){clearInterval(timer);}};
}
