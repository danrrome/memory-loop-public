import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MEDIA_DIR, createNote, getDeck} from './database.mjs';
import {enrichVocabularyNote} from './ai.mjs';
import {acquirePronunciationWithAiFallback} from './ai-speech.mjs';
import {reviewedNoteFields} from './english-import-quality.mjs';
import {normalizeManualNoteFields} from './manual-note.mjs';
import {normalizeSubtitleContext} from './subtitle-context.mjs';
import {audioMetadataJson} from './pronunciation-audio.mjs';
import {captureSourcePrompt, chooseCaptureSourceTitle} from './capture-source.mjs';
import {ENGLISH_CARD_ORDS} from './typing-card.mjs';
import {readSubtitle} from './note-media-ai.mjs';
import {createInactiveNote,resolveInactiveNote} from './inactive-notes.mjs';
import {assertReviewedVocabulary,deriveContextSpans} from './vocabulary-quality.mjs';
import {plainTypingText} from './typing-card.mjs';

const escapeHtml=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
function imageParts(dataUrl) {
  const match=String(dataUrl??'').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new RangeError('Расширение не передало корректный скриншот.');
  const content=Buffer.from(match[2],'base64');
  if (!content.length || content.length>15*1024*1024) throw new RangeError('Размер скриншота должен быть от 1 байта до 15 МБ.');
  return {extension:match[1]==='jpeg'?'jpg':match[1],content};
}
// Берём только учебные поля. Логин/пароль, cookies и лишние поля запроса
// никогда не должны попадать в сохраняемый JSON задания.
export function normalizeNoteJob(kind, input) {
  const deckId=Number(input.deckId);
  if (!Number.isSafeInteger(deckId)||deckId<1||!getDeck(deckId)) throw new RangeError('Колода не найдена.');
  if (kind==='manual') {
    normalizeManualNoteFields(input.fields||{}, {allowContextResolution:true});
    // В очереди лежит исходный текст: экранирование и выделение делаются
    // ровно один раз в prepare, а не повторно при каждой попытке.
    const fields=Object.fromEntries(['word','transcription','meaning_en','meaning_ru','sentence','source','extra','synonyms']
      .map(key=>[key,String(input.fields?.[key]??'').trim()]));
    return {deckId,fields};
  }
  if (kind!=='capture') throw new RangeError('Некорректный способ добавления.');
  const word=String(input.word??'').trim();
  if (!word||word.length>200) throw new RangeError('Введите слово или выражение длиной до 200 символов.');
  const {extension,content}=imageParts(input.imageDataUrl);
  const repairDraftId=/^[a-f0-9-]{36}$/.test(input.repairDraftId||'')?input.repairDraftId:null;
  return {deckId,word,repairDraftId,imageDataUrl:`data:image/${extension==='jpg'?'jpeg':extension};base64,${content.toString('base64')}`,
    subtitleContext:normalizeSubtitleContext(input.subtitleContext),
    originalTitle:String(input.originalTitle??'').slice(0,5000),pageTitle:String(input.pageTitle??'').slice(0,5000),pageUrl:String(input.pageUrl??'').slice(0,5000)};
}

// Подготовка может ждать сеть, но ничего не добавляет в notes/cards. Один и
// тот же полный quality pipeline используется синхронным и фоновым путём.
export async function prepareNoteCreation(kind, body) {
  if (!getDeck(body.deckId)) throw new RangeError('Колода не найдена.');
  const manual=kind==='manual';
  const fields=manual?normalizeManualNoteFields(body.fields||{}, {allowContextResolution:true}):{};
  const word=manual?body.fields?.word:body.word;
  let savedImage=null;
  if(!manual){
    const {extension,content}=imageParts(body.imageDataUrl);
    const relativePath=body.serverImagePath||`captures/${randomUUID()}.${extension}`;
    if(body.serverImagePath&&!/^batch-upload\/[a-f0-9-]+\.(?:png|jpg|webp)$/.test(body.serverImagePath))throw new RangeError('Некорректный серверный кадр.');
    if(!body.serverImagePath){mkdirSync(resolve(MEDIA_DIR,'captures'),{recursive:true});writeFileSync(resolve(MEDIA_DIR,relativePath),content,{flag:'wx'});}
    savedImage=`<img src="${escapeHtml(relativePath)}">`;
    // serverCaption передаёт только сервер пакетного импорта. Нормализатор
    // HTTP-запросов не принимает это поле от браузера или расширения.
    const caption=body.serverCaption??await readSubtitle(body.imageDataUrl);
    if(!caption)return {inactive:true,deckId:body.deckId,word,image:savedImage,reason:'На кадре нет читаемых субтитров. Подтверждённый контекст отсутствует.'};
  }
  let enrichment;
  try {enrichment=await enrichVocabularyNote(manual?{
    word,sentence:body.fields?.sentence,source:body.fields?.source,
    existingFields:{meaning_en:fields.meaning_en,meaning_ru:fields.meaning_ru,transcription:fields.transcription,extra:fields.extra,synonyms:fields.synonyms},requireComplete:true,
  }:{word,imageDataUrl:body.imageDataUrl,subtitleContext:body.subtitleContext,source:captureSourcePrompt(body.pageTitle,body.pageUrl),requireComplete:true});}
  catch(error){if(!manual&&error.code==='VOCABULARY_CONTEXT_REQUIRED')return {inactive:true,deckId:body.deckId,word,image:savedImage,reason:'Слово не удалось уверенно подтвердить по субтитрам и контексту кадра.'};throw error;}
  if(!manual){
    const normalize=value=>plainTypingText(value).normalize('NFKC').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
    const quote=normalize(deriveContextSpans(enrichment.sentence).subtitle_target);
    if(!['provided','subtitle'].includes(enrichment.sentence_origin)||!quote||!normalize(enrichment.observed_subtitle).includes(quote))
      return {inactive:true,deckId:body.deckId,word,image:savedImage,reason:'Слово или исходная реплика не подтверждены видимыми субтитрами. Карточка не участвует в занятиях.'};
  }
  const pronunciation=await acquirePronunciationWithAiFallback({word:enrichment.word||word,
    preferredQuery:enrichment.pronunciation_query,initialWiktionary:enrichment.pronunciation_wiktionary,mediaDirectory:MEDIA_DIR});
  if (!pronunciation.audio) throw new Error(pronunciation.warning||'Не удалось создать обязательную озвучку.');
  let image={};
  if (!manual) {
    image={image:savedImage,
      source:escapeHtml(chooseCaptureSourceTitle({originalTitle:body.originalTitle,aiTitle:enrichment.source_title,pageTitle:body.pageTitle}))};
  }
  const warning=[enrichment.warning,pronunciation.warning,...(pronunciation.warnings||[])].filter(Boolean).join(' ');
  return {deckId:body.deckId,repairDraftId:body.repairDraftId,fields:reviewedNoteFields(enrichment,{...fields,...image,audio:pronunciation.audio,audio_meta:audioMetadataJson(pronunciation)}),
    mode:enrichment.mode,warning};
}
export function commitNoteCreation(prepared) {
  if(prepared.inactive)return createInactiveNote(prepared);
  assertReviewedVocabulary(prepared.fields);
  const note=createNote(prepared.deckId,prepared.fields);
  if(prepared.repairDraftId)resolveInactiveNote(prepared.repairDraftId,note.id,prepared.deckId);
  return {note,cardsCreated:ENGLISH_CARD_ORDS.length,enrichmentMode:prepared.mode,warning:prepared.warning};
}
