import {createHash, randomUUID} from 'node:crypto';
import {isCreditExhausted} from './vocabulary-quality.mjs';
import {plainTypingText} from './typing-card.mjs';

// Один процесс личного сервера владеет очередью. Поля карточки и отметка
// «готово» фиксируются в одной транзакции: между ними нельзя потерять связь.
export function createNoteQueue({db, transaction, prepare, commit, available = () => true}) {
  transaction(()=>db.exec(`CREATE TABLE IF NOT EXISTS note_jobs (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
    kind TEXT NOT NULL, word TEXT NOT NULL, deck_id INTEGER NOT NULL,
    payload_json TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('queued','processing','succeeded','failed')),
    attempts INTEGER NOT NULL DEFAULT 0, error_code TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '', result_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS note_jobs_status_idx ON note_jobs(status, created_at);
  CREATE TABLE IF NOT EXISTS note_queue_control (id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO note_queue_control(id,paused) VALUES(1,0);`));
  let running = false, stopped = true, timer = null;
  const error = (status, message) => Object.assign(new Error(message), {statusCode:status});
  const paused = () => Boolean(db.prepare('SELECT paused FROM note_queue_control WHERE id=1').get().paused);
  const row = id => db.prepare('SELECT * FROM note_jobs WHERE id=?').get(id);
  function publicJob(job) {
    const result=job?.result_json ? JSON.parse(job.result_json) : null;
    // notes.word хранит безопасный HTML для шаблона. В JSON/текстовом списке
    // нужны обычные апострофы и &, а не повторное отображение &#39; / &amp;.
    if (result?.word) result.word=plainTypingText(result.word);
    return job ? {id:job.id, kind:job.kind, word:job.word, deckId:job.deck_id,
      status:job.status, attempts:job.attempts, errorCode:job.error_code,
      message:job.error_message, result,
      createdAt:job.created_at, updatedAt:job.updated_at} : null;
  }
  function capacity(extraBytes = 0, extraJobs = 1) {
    const usage=db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(payload_json AS BLOB))),0) AS bytes FROM note_jobs WHERE status!='succeeded'").get();
    if (usage.count + extraJobs > 30 || usage.bytes + extraBytes > 80*1024*1024)
      throw error(429, 'Очередь заполнена. Дождись обработки или удали ненужные задания с ошибками.');
  }
  function enqueue(requestId, kind, payload) {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(String(requestId || ''))) throw new RangeError('Некорректный номер отправки.');
    if (!['manual','capture','batch'].includes(kind)) throw new RangeError('Некорректный способ добавления.');
    const json=JSON.stringify(payload), fingerprint=createHash('sha256').update(kind+'\n'+json).digest('hex');
    const previous=db.prepare('SELECT * FROM note_jobs WHERE request_id=?').get(requestId);
    if (previous) {
      if (previous.fingerprint!==fingerprint) throw error(409, 'Номер отправки уже использован для другого слова или кадра.');
      return publicJob(previous);
    }
    capacity(Buffer.byteLength(json));
    const id=randomUUID(), time=new Date().toISOString();
    db.prepare("INSERT INTO note_jobs(id,request_id,fingerprint,kind,word,deck_id,payload_json,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'queued',?,?)")
      .run(id,requestId,fingerprint,kind,payload.word || payload.fields.word,payload.deckId,json,time,time);
    wake();
    return publicJob(row(id));
  }
  function list() {
    // Активные задания не должны исчезать за большим числом завершённых.
    const jobs=db.prepare("SELECT * FROM note_jobs ORDER BY CASE status WHEN 'processing' THEN 0 WHEN 'queued' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END, created_at DESC LIMIT 60").all();
    return {jobs:jobs.map(publicJob), paused:paused()};
  }
  function retry(id) {
    const job=row(id);
    if (!job) throw error(404,'Задание не найдено.');
    if (job.status!=='failed') return publicJob(job);
    if (job.error_code==='CREDITS') db.prepare('UPDATE note_queue_control SET paused=0 WHERE id=1').run();
    db.prepare("UPDATE note_jobs SET status='queued',error_code='',error_message='',updated_at=? WHERE id=?").run(new Date().toISOString(),id);
    wake();return publicJob(row(id));
  }
  function discard(id) {
    const job=row(id);
    if (!job) throw error(404,'Задание не найдено.');
    if (job.status!=='failed') throw error(409,'Удалить можно только задание с ошибкой.');
    db.prepare('DELETE FROM note_jobs WHERE id=?').run(id);
    return {ok:true};
  }
  function resume() {
    db.prepare('UPDATE note_queue_control SET paused=0 WHERE id=1').run();
    wake();return list();
  }
  function wake() {
    if (stopped || running || timer) return;
    timer=setTimeout(()=>{timer=null;void drain();},25);
    timer.unref?.();
  }
  async function drain() {
    if (running || stopped || paused() || !available()) return;
    running=true;
    try {
      while (!stopped && !paused()) {
        const job=db.prepare("SELECT * FROM note_jobs WHERE status='queued' ORDER BY created_at,rowid LIMIT 1").get();
        if (!job) break;
        db.prepare("UPDATE note_jobs SET status='processing',attempts=attempts+1,updated_at=? WHERE id=?").run(new Date().toISOString(),job.id);
        try {
          const prepared=await prepare(job.kind,JSON.parse(job.payload_json));
          transaction(()=>{
            const result=commit(prepared);
            // В результате нет raw-полей, снимков, ключей или данных авторизации.
            db.prepare("UPDATE note_jobs SET status='succeeded',payload_json='{}',result_json=?,updated_at=? WHERE id=?")
              .run(JSON.stringify(result),new Date().toISOString(),job.id);
          });
        } catch(failure) {
          const credits=isCreditExhausted(failure);
          const code=credits?'CREDITS':failure.code==='NOTE_BATCH_INTERRUPTED'?'INTERRUPTED':failure.code==='VOCABULARY_CONTEXT_REQUIRED'?'CONTEXT':'GENERATION';
          // Не возвращаем клиенту произвольный provider error: он может содержать служебные данные.
          const message=credits?'Недостаточно средств OpenAI. Пополни баланс и нажми «Повторить». Очередь приостановлена.':
            code==='INTERRUPTED'?'Обработка прервана при остановке сервера. Готовые результаты сохранены; нажми «Повторить».':
            code==='CONTEXT'?'Недостаточно контекста. Удали это задание и добавь слово с более подходящим кадром.':
            'Не удалось завершить проверку, озвучку или изображение. Готовые результаты сохранены; можно повторить.';
          transaction(()=>{
            db.prepare("UPDATE note_jobs SET status='failed',error_code=?,error_message=?,updated_at=? WHERE id=?").run(code,message,new Date().toISOString(),job.id);
            if (credits) db.prepare('UPDATE note_queue_control SET paused=1 WHERE id=1').run();
          });
        }
      }
    } finally {running=false;}
  }
  function start() {
    if (!stopped) return;
    // Не повторяем платный запрос автоматически, если процесс погиб во время
    // его выполнения: неизвестно, успел ли провайдер списать средства.
    db.prepare("UPDATE note_jobs SET status='failed',error_code='INTERRUPTED',error_message='Обработка прервалась при перезапуске сервера. Нажми «Повторить».',updated_at=? WHERE status='processing'")
      .run(new Date().toISOString());
    stopped=false;wake();
  }
  async function stop() {
    stopped=true;clearTimeout(timer);timer=null;
    while (running) await new Promise(resolve=>setTimeout(resolve,20));
  }
  return {stopping:()=>stopped,enqueue,list,get:id=>publicJob(row(id)),retry,discard,resume,start,stop,drain};
}
