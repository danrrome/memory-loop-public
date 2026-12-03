import {randomUUID} from 'node:crypto';
import {db,withDatabaseTransaction} from './database.mjs';

withDatabaseTransaction(()=>db.exec(`CREATE TABLE IF NOT EXISTS inactive_notes (
  id TEXT PRIMARY KEY, deck_id INTEGER NOT NULL, word TEXT NOT NULL, reason TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '', resolved_note_id INTEGER, created_at TEXT NOT NULL
); CREATE INDEX IF NOT EXISTS inactive_notes_deck_idx ON inactive_notes(deck_id);`));
export function createInactiveNote({deckId,word,reason,image=''}) {
  const id=randomUUID();
  db.prepare('INSERT INTO inactive_notes(id,deck_id,word,reason,image,created_at) VALUES(?,?,?,?,?,?)').run(id,deckId,word,reason,image,new Date().toISOString());
  return {note:{id:null,word},inactive:true,draftId:id,reason,cardsCreated:0};
}
export function listInactiveNotes({deckId=null,query=''}={}) {
  return db.prepare(`SELECT i.id,i.deck_id AS deckId,i.word,i.reason,i.image,i.created_at AS createdAt
    FROM inactive_notes i JOIN decks d ON d.id=i.deck_id
    WHERE i.resolved_note_id IS NULL AND (? IS NULL OR d.name=(SELECT name FROM decks WHERE id=?) OR d.name LIKE (SELECT name||'::%' FROM decks WHERE id=?))
    AND i.word LIKE ? ORDER BY i.created_at DESC LIMIT 500`).all(deckId,deckId,deckId,'%'+query+'%');
}
export function resolveInactiveNote(id,noteId,deckId) {
  db.prepare('UPDATE inactive_notes SET resolved_note_id=? WHERE id=? AND deck_id=?').run(noteId,id,deckId);
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='note_batch_items'").get()){
    const note=db.prepare('SELECT image FROM notes WHERE id=?').get(noteId),path=String(note?.image||'').match(/src=["']([^"']+)["']/)?.[1]||'';
    db.prepare("UPDATE note_batch_items SET status='ready',note_id=?,image_path=?,reason='' WHERE draft_id=?").run(noteId,path,id);
  }
}
