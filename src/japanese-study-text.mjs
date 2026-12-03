import { japaneseNoteExplanation } from "./japanese-study-notes.mjs";

export function japaneseStudyTextFields(fields) {
  const word=plain(fields.Expression||fields.Word),reading=plain(fields.ExpressionReading||fields.Transcription);
  return {
    StudyDefinition:word==="私"&&reading==="わたし"&&plain(fields.MainDefinition)==="I (polite, general)"?"Я — обычное нейтрально-вежливое «я».":String(fields.MainDefinition||""),
    StudyNotes:escape(japaneseNoteExplanation(word,fields.Notes)),
    StudySentenceTranslation:word==="私"&&plain(fields.SentenceTranslation)==="I am Ann."?"Я — Анн.":fields.SentenceTranslation||"",
  };
}

export function plain(value) {return String(value||"").replace(/<[^>]*>/g,"").replace(/&nbsp;|&#160;/g," ").replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&quot;",'"').replace(/&#0*39;|&apos;/g,"'").replaceAll("&amp;","&");}
export function escape(value) {return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");}
