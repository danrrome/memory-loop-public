const labels={queued:'В очереди',processing:'Обрабатывается',succeeded:'Готово',failed:'Ошибка'};
const pendingKey='memory-loop-pending-note-1';

// Список существует независимо от экрана занятий. Сервер продолжит работу,
// даже если страница закрыта; таймер нужен только для обновления подписи.
export function createNoteQueueView({root,request,onReady=()=>{},onPending=()=>{},onAccepted=()=>{},storage=globalThis.localStorage}) {
  let pending=null,busy=false,timer=null,seen=new Set(),initialized=false,revision=0;
  const message=root.querySelector('[data-queue-message]');
  const list=root.querySelector('[data-queue-list]');
  const retrySend=root.querySelector('[data-queue-send]');
  const resume=root.querySelector('[data-queue-resume]');
  const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  try {pending=JSON.parse(storage.getItem(pendingKey)||'null');}catch{}
  if (!pending?.requestId || pending.kind!=='manual') pending=null;
  if(pending)root.open=true;
  const updatePending=()=>{retrySend.hidden=!pending;onPending(Boolean(pending));};
  async function deliver() {
    if (!pending || busy) return;
    busy=true;retrySend.disabled=true;
    const sending=pending;
    try {
      const {job}=await request('/api/note-jobs',{method:'POST',body:JSON.stringify(sending)});
      pending=null;try{storage.removeItem(pendingKey);}catch{}onAccepted(job);updatePending();await refresh();
      return job;
    }catch(failure){
      root.open=true;
      message.textContent=failure.status?failure.message:'Отправка не подтверждена. Повтори её — второе задание не появится.';
      // Однозначный отказ до принятия задания не требует сохранения квитанции.
      if (failure.status && failure.status<500 && failure.status!==408) {pending=null;storage.removeItem(pendingKey);}
      updatePending();throw failure;
    }finally{busy=false;retrySend.disabled=false;}
  }
  async function submit(payload) {
    if (pending || busy) throw Error('Сначала подтверди предыдущую отправку кнопкой «Повторить отправку».');
    pending={requestId:crypto.randomUUID(),kind:'manual',payload};
    try{storage.setItem(pendingKey,JSON.stringify(pending));}catch{pending=null;throw Error('Браузер не разрешает сохранить отправку. Проверь доступ к хранилищу.');}
    updatePending();return deliver();
  }
  async function refresh() {
    if (document.hidden) return;
    const token=++revision;
    try{
      const payload=await request('/api/note-jobs',{cache:'no-store'});
      if(token!==revision)return;
      const {jobs,paused,available}=payload;
      const active=jobs.filter(job=>job.status==='queued'||job.status==='processing').length;
      const failed=jobs.filter(job=>job.status==='failed').length;
      root.querySelector('summary').textContent='Добавление слов'+(active?` — в работе: ${active}`:'')+(failed?` · ошибок: ${failed}`:'');
      message.textContent=paused?'Очередь приостановлена: пополни баланс OpenAI, затем продолжи обработку.':
        !available?'Сервис ИИ пока недоступен. Принятые задания сохранены.':pending?'Отправка не подтверждена. Нажми «Повторить отправку».':'';
      resume.hidden=!paused;
      list.innerHTML=jobs.map(job=>`<li class="note-job note-job-${job.result?.inactive?'failed':job.status}"><div><strong>${escape(job.result?.word||job.word)}</strong><span class="note-job-status">${escape(job.result?.inactive?'Неактивна':job.result?.batchComplete?`${job.result.ready} готово`:labels[job.status]||job.status)}</span></div>${(job.result?.reason||job.message)?`<p>${escape(job.result?.reason||job.message)}</p>`:''}${job.result?.warning?`<p>${escape(job.result.warning)}</p>`:''}${job.status==='failed'?`<div class="note-job-actions"><button type="button" data-job-retry="${escape(job.id)}">Повторить</button><button type="button" data-job-remove="${escape(job.id)}">Убрать</button></div>`:''}</li>`).join('');
      const completed=new Set(jobs.filter(j=>j.status==='succeeded').map(j=>j.id));
      if (initialized && [...completed].some(id=>!seen.has(id))) onReady();
      seen=completed;initialized=true;
      root.querySelector('[data-queue-empty]').hidden=jobs.length>0;
    }catch(failure){if(token===revision)message.textContent='Не удалось обновить очередь. Принятые сервером задания продолжают обрабатываться.';}
  }
  retrySend.addEventListener('click',()=>{void deliver().catch(()=>{});});
  resume.addEventListener('click',async()=>{resume.disabled=true;try{await request('/api/note-jobs/resume',{method:'POST',body:'{}'});await refresh();}catch{message.textContent='Не удалось продолжить очередь.';}finally{resume.disabled=false;}});
  list.addEventListener('click',async event=>{
    const button=event.target.closest('button');if(!button)return;
    const retry=button.dataset.jobRetry,remove=button.dataset.jobRemove;
    if(!retry&&!remove)return;
    if(remove&&!confirm('Убрать задание с ошибкой? Существующие карточки останутся.'))return;
    button.disabled=true;
    try{await request(`/api/note-jobs/${retry||remove}${retry?'/retry':''}`,{method:retry?'POST':'DELETE',body:retry?'{}':JSON.stringify({confirm:true})});await refresh();}
    catch(failure){message.textContent=failure.message;button.disabled=false;}
  });
  updatePending();
  return {submit,refresh,start(){void refresh();timer=setInterval(()=>void refresh(),4000);},stop(){clearInterval(timer);revision++;}};
}
