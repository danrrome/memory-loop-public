import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { db, importEnglishVocabularyPayload, findNoteBySourceGuid } from '../src/database.mjs';
import { prepareEnglishImportPayload, assertReviewedImport } from '../src/english-import-quality.mjs';
import { configuredModel } from '../src/ai.mjs';

const projectRoot=resolve(import.meta.dirname,'..');
const dataRoot=resolve(process.env.SRS_DATA_DIR||resolve(projectRoot,'data'));
const mediaRoot=resolve(process.env.SRS_MEDIA_DIR||resolve(dataRoot,'media'));
const manifestPath=resolve(projectRoot,process.env.SRS_IELTS_MANIFEST||'resources/imports/ielts-vocabulary-manifest.json');
function readManifest(){const m=JSON.parse(readFileSync(manifestPath,'utf8'));if(m.format!==1||m.sourceNamespace!=='ielts'||!Array.isArray(m.notes))throw Error('Некорректный IELTS manifest.');return m;}
const manifest=readManifest(),batchName=manifest.batchName||'ielts-vocabulary';
if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(batchName))throw Error('Некорректное имя IELTS batch.');
const workRoot=resolve(dataRoot,'import-work',batchName),progressPath=resolve(workRoot,'prepared-items.json'),enrichedPath=resolve(workRoot,'enriched.json');
const readProgress=()=>existsSync(progressPath)?JSON.parse(readFileSync(progressPath,'utf8')):{items:{}};
const writeJson=(path,value)=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path+'.tmp',JSON.stringify(value,null,2));renameSync(path+'.tmp',path);};
const alreadyImported=item=>Boolean(findNoteBySourceGuid('ielts:'+item.sourceGuid));
const escape=s=>String(s||'').replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
async function prepare(){
  const progress=readProgress();
  const raw={...manifest,notes:manifest.notes.map((item,index)=>({sourceGuid:item.sourceGuid,sourceOrder:index,fields:{word:item.word,sentence:item.sentence||'',source:manifest.sourceTitle||'IELTS vocabulary',image:item.image?`<img src="${escape(item.image)}">`:'',fields_json:JSON.stringify({Collection:'IELTS'})}}))};
  const payload=await prepareEnglishImportPayload(raw,{mediaDirectory:mediaRoot,preparedByGuid:new Map(Object.entries(progress.items)),alreadyImported,onPrepared:item=>{
    progress.items[item.sourceGuid]=item;progress.updatedAt=new Date().toISOString();writeJson(progressPath,progress);console.log(JSON.stringify({event:'reviewed',word:item.fields.word}));
  }});
  payload.preparedAt=new Date().toISOString();payload.model=configuredModel();writeJson(enrichedPath,payload);console.log(JSON.stringify({event:'complete',...auditPayload(payload)}));
}
function auditPayload(payload){
  if(payload.format!==1||payload.sourceNamespace!=='ielts'||payload.notes.length!==manifest.notes.length)throw Error('IELTS payload не совпадает с manifest.');
  const expected=new Set(manifest.notes.map(n=>n.sourceGuid)),seen=new Set();
  for(const item of payload.notes){if(!expected.has(item.sourceGuid)||seen.has(item.sourceGuid))throw Error('Некорректный или повторный GUID.');seen.add(item.sourceGuid);}
  assertReviewedImport(payload,{alreadyImported});
  return{notes:payload.notes.length,cards:payload.notes.length*4,reviewed:payload.notes.filter(n=>!alreadyImported(n)).length};
}
function runImport(){if(!existsSync(enrichedPath))throw Error('Сначала выполните prepare.');const p=JSON.parse(readFileSync(enrichedPath,'utf8'));const audit=auditPayload(p);const result=importEnglishVocabularyPayload(p);console.log(JSON.stringify({event:'imported',audit,result}));}
const command=process.argv[2]||'status';
if(command==='prepare')await prepare();
else if(command==='audit')console.log(JSON.stringify(auditPayload(JSON.parse(readFileSync(enrichedPath,'utf8')))));
else if(command==='import')runImport();
else if(command==='retry'){const guid=process.argv[3];if(!manifest.notes.some(n=>n.sourceGuid===guid))throw Error('Неизвестный sourceGuid.');const p=readProgress();delete p.items[guid];writeJson(progressPath,p);}
else if(command==='status')console.log(JSON.stringify({batchName,prepared:Object.keys(readProgress().items).length,total:manifest.notes.length,enriched:existsSync(enrichedPath)}));
else throw Error('Команда: prepare, audit, import, retry <sourceGuid> или status.');
