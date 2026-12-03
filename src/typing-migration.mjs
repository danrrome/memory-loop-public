import { TYPING_TEMPLATE, TYPING_TEMPLATE_ORD } from './typing-card.mjs';

export function migrateTypingCards(database,{now=new Date(), manageTransaction=true}={}){
  if(manageTransaction)database.exec('BEGIN IMMEDIATE');
  try{
    database.exec(`CREATE TABLE IF NOT EXISTS typing_review_receipts(
      request_id TEXT PRIMARY KEY,card_id INTEGER NOT NULL,payload_hash TEXT NOT NULL,
      result_json TEXT NOT NULL,created_at TEXT NOT NULL)`);
    const base=database.prepare('SELECT count(*) AS n FROM templates WHERE ord IN(0,1,2)').get().n;
    let inserted=0;
    if(base===3){
      const t=TYPING_TEMPLATE;
      database.prepare(`INSERT INTO templates(ord,name,front,back,css) VALUES(?,?,?,?,?)
        ON CONFLICT(ord) DO UPDATE SET name=excluded.name,front=excluded.front,back=excluded.back,css=excluded.css`).run(t.ord,t.name,t.front,t.back,t.css);
      inserted=Number(database.prepare(`INSERT INTO cards(note_id,template_ord,due,stability,difficulty,elapsed_days,scheduled_days,learning_steps,reps,lapses,state,last_review)
        SELECT n.id,?, ?,0,0,0,0,0,0,0,0,NULL FROM notes n
        WHERE n.note_type='english_context'
          AND (SELECT count(*) FROM cards c WHERE c.note_id=n.id AND c.template_ord IN(0,1,2))=3
          AND NOT EXISTS(SELECT 1 FROM cards c WHERE c.note_id=n.id AND c.template_ord=?)`).run(TYPING_TEMPLATE_ORD,new Date(now).toISOString(),TYPING_TEMPLATE_ORD).changes);
    }
    if(manageTransaction)database.exec('COMMIT');return {inserted,templateOrd:TYPING_TEMPLATE_ORD};
  }catch(error){if(manageTransaction)database.exec('ROLLBACK');throw error;}
}
