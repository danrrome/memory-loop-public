import {createHash} from "node:crypto";
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,statSync} from "node:fs";
import {dirname,resolve,sep} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {buildKanaCurriculum} from "../src/kana-data.mjs";
import {synthesizePronunciationAudio} from "../src/ai-speech.mjs";

const root=resolve(import.meta.dirname,"..");
const data=resolve(process.env.SRS_DATA_DIR||resolve(root,"data"));
const media=resolve(process.env.SRS_MEDIA_DIR||resolve(data,"media"));
const work=resolve(data,"import-work/kana-2026-09-26");
const progressFile=resolve(work,"prepared.json");
const payloadFile=resolve(work,"enriched.json");
const curriculum=buildKanaCurriculum();
const command=process.argv[2]||"status";

if(command==="prepare") await prepare();
else if(command==="audit") console.log(JSON.stringify(audit(readJson(payloadFile)),null,2));
else if(command==="import") {
  const payload=readJson(payloadFile);
  const checks=audit(payload);
  const {importKanaPayload,db}=await import("../src/database.mjs");
  try { console.log(JSON.stringify({checks,...importKanaPayload(payload)},null,2)); }
  finally {db.close();}
} else if(command==="status") {
  console.log(JSON.stringify({decks:curriculum.decks.map(d=>({name:d.name,notes:d.notes.length,limit:d.dailyNewLimit})),prepared:existsSync(progressFile)?Object.keys(readJson(progressFile).notes).length:0},null,2));
} else throw new Error("Команда: status, prepare, audit или import.");

async function prepare() {
  mkdirSync(work,{recursive:true});
  mkdirSync(resolve(media,"japanese/kana"),{recursive:true});
  const progress=existsSync(progressFile)?readJson(progressFile):{format:1,notes:{}};
  const databasePath=process.env.SRS_DATABASE_PATH||resolve(data,"english-srs.sqlite");
  const existingDb=existsSync(databasePath)?new DatabaseSync(databasePath,{readOnly:true}):null;
  const jobs=curriculum.decks.flatMap(deck=>deck.notes.map(note=>({deck,note})));
  const audioJobs=new Map();
  let next=0,completed=0;
  try {
    // Четыре независимые записи одновременно: ограниченная нагрузка на источники,
    // без сотен параллельных HTTP-запросов. Общие для двух азбук звуки скачиваются раз.
    await Promise.all(Array.from({length:4},async()=>{
      while(next<jobs.length) {
        const {deck,note}=jobs[next++];
        const signature=hash(JSON.stringify({deck:deck.name,note}));
        let prepared=progress.notes[note.sourceGuid];
        if(!prepared || prepared.signature!==signature) {
          const audioKey=JSON.stringify(note.audio);
          if(!audioJobs.has(audioKey)) audioJobs.set(audioKey,prepareAudio(note,existingDb));
          const pronunciation=await audioJobs.get(audioKey);
          prepared={sourceGuid:note.sourceGuid,signature,fields:{
            word:escapeHtml(note.word),transcription:escapeHtml(note.reading),
            meaning_en:escapeHtml(note.category),meaning_ru:escapeHtml(note.explanation),
            sentence:note.example?`${escapeHtml(note.example)}<small>${escapeHtml(note.exampleReading||"")} · ${escapeHtml(note.exampleMeaning||"")}</small>`:"",
            extra:escapeHtml(note.extra||""),source:escapeHtml(note.source),
            audio:pronunciation.audio,audio_meta:JSON.stringify(pronunciation.metadata),
            fields_json:JSON.stringify({ScriptTitle:deck.title,Category:note.category,Question:note.question,
              AudioLabel:note.audioLabel||"Произношение",VoiceLabel:pronunciation.metadata.synthetic?"AI-озвучка · японский":`Запись · ${pronunciation.metadata.provider}`}),
          }};
          progress.notes[note.sourceGuid]=prepared;
          progress.updatedAt=new Date().toISOString();
          writeJson(progressFile,progress);
        }
        completed++;
        console.log(JSON.stringify({event:"prepared",completed,total:jobs.length,word:note.word,deck:deck.script}));
      }
    }));
    const payload={format:1,version:curriculum.version,preparedAt:new Date().toISOString(),decks:curriculum.decks.map(deck=>({
      name:deck.name,dailyNewLimit:deck.dailyNewLimit,notes:deck.notes.map(note=>progress.notes[note.sourceGuid]),
    }))};
    const result=audit(payload);
    writeJson(payloadFile,payload);
    console.log(JSON.stringify({event:"complete",...result},null,2));
  } finally {existingDb?.close();}
}

async function prepareAudio(note,existingDb) {
  if(note.audio.url) {
    const filename=`${note.audio.key}.mp3`;
    const relative=`japanese/kana/${filename}`;
    const path=resolve(media,relative);
    if(!existsSync(path)) {
      let content;
      for(let attempt=0;attempt<3;attempt++) {
        try {
          const response=await fetch(note.audio.url,{signal:AbortSignal.timeout(25_000)});
          if(!response.ok) throw new Error(`audio HTTP ${response.status}`);
          content=Buffer.from(await response.arrayBuffer());
          if(content.length<200 || content.subarray(0,100).toString().includes("<!DOCTYPE")) throw new Error("Не получен MP3.");
          break;
        } catch(error) {if(attempt===2)throw new Error(`${note.word}: ${error.message}`);await new Promise(r=>setTimeout(r,1500));}
      }
      writeFileSync(path+".tmp",content);renameSync(path+".tmp",path);
    }
    return {audio:`[sound:${relative}]`,metadata:{status:"found",provider:note.audio.provider,language:"ja",input:note.word,sourceUrl:note.audio.url,synthetic:false,privateUseOnly:true}};
  }
  const text=note.audio.text;
  if(!text) throw new Error(`${note.word}: отсутствует текст озвучки.`);
  // Для примера сначала пробуем уже имеющуюся человеческую запись Kaishi,
  // причём совпадать должно полное слово или его чтение, а не подстрока.
  const existing=existingDb?.prepare("SELECT audio FROM notes WHERE note_type='japanese_kiku' AND (word=? OR transcription=?) AND audio<>'' LIMIT 1").get(text,text);
  if(existing && audioFiles(existing.audio).length && audioFiles(existing.audio).every(file=>existsSync(safeMedia(file)))) {
    return {audio:existing.audio,metadata:{status:"imported",provider:"Kaishi 1.5k",language:"ja",input:text,synthetic:false}};
  }
  return synthesizePronunciationAudio({text,language:"ja",mediaDirectory:media});
}

function audit(payload) {
  if(payload.format!==1 || payload.decks?.length!==2) throw new Error("Неверный kana payload.");
  let voices=0,aiVoices=0;
  const seen=new Set();
  const groups=[];
  for(const source of curriculum.decks) {
    const deck=payload.decks.find(d=>d.name===source.name);
    if(!deck || deck.notes.length!==source.notes.length)throw new Error(`Неполная колода ${source.name}.`);
    for(const [index,item] of deck.notes.entries()) {
      const original=source.notes[index];
      if(item.sourceGuid!==original.sourceGuid || seen.has(item.sourceGuid))throw new Error("GUID/порядок каны не совпадает.");
      seen.add(item.sourceGuid);
      for(const field of ["word","transcription","meaning_ru","audio","audio_meta","fields_json"])if(!item.fields[field])throw new Error(`${item.sourceGuid}: пустое ${field}.`);
      if(item.fields.word!==escapeHtml(original.word))throw new Error("Неверный знак.");
      const files=audioFiles(item.fields.audio);
      if(!files.length || files.some(file=>!existsSync(safeMedia(file)) || statSync(safeMedia(file)).size<200))throw new Error(`${original.word}: нет файла аудио.`);
      const meta=JSON.parse(item.fields.audio_meta);
      if(meta.synthetic)aiVoices++;else voices++;
      const fields=JSON.parse(item.fields.fields_json);
      if(!fields.Question || !fields.Category || !fields.VoiceLabel)throw new Error("Неполные поля шаблона.");
    }
    groups.push({name:deck.name,notes:deck.notes.length,cards:deck.notes.length,dailyNewLimit:deck.dailyNewLimit});
  }
  return {decks:groups,totalNotes:seen.size,recordedVoices:voices,aiVoices,payloadSha256:hash(JSON.stringify(payload))};
}
function safeMedia(file) {const path=resolve(media,file);if(!path.startsWith(media+sep))throw new Error("Media path вне каталога.");return path;}
function audioFiles(value){return [...String(value).matchAll(/\[sound:([^\]]+)\]/g)].map(m=>m[1]);}
function readJson(path){return JSON.parse(readFileSync(path,"utf8"));}
function writeJson(path,value){mkdirSync(dirname(path),{recursive:true});writeFileSync(path+".tmp",JSON.stringify(value,null,2));renameSync(path+".tmp",path);}
function hash(value){return createHash("sha256").update(value).digest("hex");}
function escapeHtml(value){return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");}
