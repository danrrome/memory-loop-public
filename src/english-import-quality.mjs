import { subtitleContextOf } from './subtitle-context.mjs';
import { readFileSync, realpathSync, existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { enrichVocabularyNote } from './ai.mjs';
import { acquirePronunciationWithAiFallback, synthesizePronunciationAudio } from './ai-speech.mjs';
import { assertReviewedVocabulary, qualityError } from './vocabulary-quality.mjs';
import { plainTypingText } from './typing-card.mjs';

import { safeLearningSentence, reviewedNoteFields as convertReviewedNoteFields } from "./reviewed-note-fields.mjs";
export { safeLearningSentence };
export function reviewedNoteFields(enrichment, original = {}) {
  return convertReviewedNoteFields(enrichment, original, assertReviewedVocabulary);
}
function imageEvidence(fields,mediaDirectory){
  const match=String(fields.image||'').match(/src=["']([^"']+)["']/i);if(!match||!mediaDirectory)return'';
  const relative=match[1];if(/^(?:https?:|data:|\/)/i.test(relative))return'';
  const root=realpathSync(mediaDirectory),file=resolve(root,relative);if(!file.startsWith(root+sep)||!existsSync(file))throw qualityError('Изображение импорта недоступно.');
  const actual=realpathSync(file);if(!actual.startsWith(root+sep))throw qualityError('Изображение импорта находится вне каталога медиа.');
  const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[extname(file).toLowerCase()];if(!mime)return'';
  const bytes=readFileSync(file);if(bytes.length>12*1024*1024)throw qualityError('Изображение импорта слишком велико для проверки.');
  return'data:'+mime+';base64,'+bytes.toString('base64');
}
function validateMediaFiles(fields,mediaDirectory){
  if(!mediaDirectory)return;
  const root=realpathSync(mediaDirectory);
  const refs=[...String(fields.audio||'').matchAll(/\[sound:([^\]]+)\]/g)].map(m=>m[1]);
  for(const match of String(fields.image||'').matchAll(/src=["']([^"']+)["']/gi))if(!/^(?:https?:|data:)/i.test(match[1]))refs.push(match[1]);
  for(const rel of refs){const path=resolve(root,rel);if(!path.startsWith(root+sep)||!existsSync(path)||!realpathSync(path).startsWith(root+sep))throw qualityError('Медиа импортируемой заметки недоступно или находится вне каталога.');}
}

// All items are prepared before the caller starts its SQLite transaction.
// A failed item leaves the learning collection untouched; callers may checkpoint progress.
export async function prepareEnglishImportPayload(payload,{enrich=enrichVocabularyNote,mediaDirectory,preparedByGuid=new Map(),onPrepared=()=>{},alreadyImported=()=>false,aiClientOptions={}}={}){
  if(!Array.isArray(payload?.notes))throw new TypeError('Импорт должен содержать notes.');
  const notes=[];
  for(const item of payload.notes){
    if(alreadyImported(item)){notes.push(item);continue;}
    const fields=item.fields||{};let existing=preparedByGuid.get(item.sourceGuid)||item;
    // Only resume if both the input and the approved final fields still match.
    const input=JSON.stringify(fields);
    if(existing!==item&&existing.qualityInput!==input)existing=item;
    let reviewed=false;try{assertReviewedVocabulary(existing.fields);reviewed=true;}catch{}
    if(reviewed){validateMediaFiles(existing.fields,mediaDirectory);notes.push(existing);continue;}
    const result=await enrich({word:plainTypingText(fields.word),sentence:fields.sentence||'',source:plainTypingText(fields.source||payload.sourceTitle||''),subtitleContext:subtitleContextOf(fields),imageDataUrl:imageEvidence(fields,mediaDirectory),existingFields:{meaning_en:plainTypingText(fields.meaning_en),meaning_ru:plainTypingText(fields.meaning_ru),extra:plainTypingText(fields.extra),transcription:plainTypingText(fields.transcription)},requireComplete:true,aiClientOptions});
    const converted=reviewedNoteFields(result,fields);
    if(plainTypingText(fields.word)!==result.word||!fields.audio){
      if(!mediaDirectory)throw qualityError('Для озвучки исправленной формы нужен каталог медиа.');
      let sound=await acquirePronunciationWithAiFallback({word:result.word,preferredQuery:result.word,mediaDirectory});
      if((sound.metadata?.input||sound.metadata?.lookupTerm||'').toLowerCase()!==result.word.toLowerCase())sound=await synthesizePronunciationAudio({text:result.word,mediaDirectory});
      if(!sound.audio)throw qualityError('Не удалось подготовить озвучку импортируемой записи.');
      converted.audio=sound.audio;converted.audio_meta=JSON.stringify(sound.metadata);
    }
    validateMediaFiles(converted,mediaDirectory);
    const prepared={...item,fields:converted,qualityInput:input};assertReviewedVocabulary(converted);notes.push(prepared);await onPrepared(prepared);
  }
  return{...payload,notes};
}
export function assertReviewedImport(payload,{alreadyImported=()=>false}={}){
  for(const item of payload.notes||[])if(!alreadyImported(item))assertReviewedVocabulary(item.fields);
}
