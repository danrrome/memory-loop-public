import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync, renameSync } from 'node:fs';
import { resolve, dirname, extname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import OpenAI from 'openai';
import { enrichVocabularyNote, configuredModel } from '../src/ai.mjs';
import { validateLearningFields, isCreditExhausted } from '../src/vocabulary-quality.mjs';
import { gradeVocabularyCandidate, REFERENCE_CHECKS, classifyEvaluationError } from '../src/vocabulary-evaluation.mjs';
const args=new Map();for(let i=2;i<process.argv.length;i++){const key=process.argv[i];args.set(key,process.argv[i+1]?.startsWith('--')?true:process.argv[++i]??true);}
if(!args.get('--fixtures'))throw Error('Укажите --fixtures <json>. Реальные API-вызовы только с --live.');
const fixtures=JSON.parse(readFileSync(resolve(args.get('--fixtures')),'utf8'));if(!Array.isArray(fixtures))throw Error('Ожидается массив эталонов.');
const count=Math.min(fixtures.length,Number(args.get('--limit')||fixtures.length));if(!Number.isInteger(count)||count<1)throw Error('Некорректный --limit.');
const selected=fixtures.slice(0,count);for(const c of selected)if(!c.id||!c.input_word||!c.expected_word||!c.expected_ru||!c.expected_en)throw Error('Неполный эталон.');
if(!args.get('--live')){console.log(JSON.stringify({live:false,cases:selected.length,ids:selected.map(c=>c.id)}));process.exit(0);}
if(!process.env.OPENAI_API_KEY)throw Error('OPENAI_API_KEY обязателен для --live.');
if(!args.get('--output'))throw Error('Для реального прогона нужен --output в закрытом рабочем каталоге.');
const output=resolve(args.get('--output'));mkdirSync(dirname(output),{recursive:true});
const model=process.env.OPENAI_EVAL_MODEL||process.env.OPENAI_REVIEW_MODEL||configuredModel();const client=new OpenAI({apiKey:process.env.OPENAI_API_KEY,maxRetries:0});
const version=createHash('sha256').update(readFileSync(new URL('../src/ai.mjs',import.meta.url))).update(readFileSync(new URL('../src/vocabulary-quality.mjs',import.meta.url))).update(readFileSync(new URL('../src/vocabulary-hint.mjs',import.meta.url))).update(readFileSync(new URL('../src/vocabulary-evaluation.mjs',import.meta.url))).update(readFileSync(new URL('../src/subtitle-context.mjs',import.meta.url))).update(readFileSync(import.meta.filename)).update(JSON.stringify({generator:configuredModel(),reviewer:process.env.OPENAI_REVIEW_MODEL||configuredModel(),grader:model,fixtures})).digest('hex');
const previous=existsSync(output)?JSON.parse(readFileSync(output,'utf8')):null;
const selectedIds=new Set(selected.map(c=>c.id));
const results=previous?.codeVersion===version?(previous.results||[]).filter(r=>(r.grade||(r.outcome==='needs_context'&&r.passed))&&selectedIds.has(r.id)):[];const completed=new Set(results.map(r=>r.id));let next=0, halted=false, stopReason="";

function save(){const report={codeVersion:version,model,stopReason,cases:count,completed:results.length,evaluated:results.filter(r=>r.grade).length,clarifications:results.filter(r=>r.outcome==='needs_context').length,blocked:results.filter(r=>r.code==='VOCABULARY_PROVIDER_CREDITS').length,passed:results.filter(r=>r.passed).length,results};writeFileSync(output+'.tmp',JSON.stringify(report,null,2));renameSync(output+'.tmp',output);}
function picture(c){if(!args.get('--media-root')||!c.image)return'';const rel=String(c.image).match(/src=["']([^"']+)/)?.[1];if(!rel||/^(?:https?:|data:|\/)/i.test(rel))return'';const root=realpathSync(resolve(args.get('--media-root'))),path=resolve(root,rel);if(!path.startsWith(root+sep)||!existsSync(path))return'';const actual=realpathSync(path);if(!actual.startsWith(root+sep))throw Error('Image outside root');const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[extname(path)];if(!mime)return'';return'data:'+mime+';base64,'+readFileSync(path).toString('base64');}
async function worker(){while(next<selected.length&&!halted){const c=selected[next++];if(completed.has(c.id))continue;const start=Date.now();let result;
 try{
  const candidate=await enrichVocabularyNote({word:c.input_word,sentence:c.input_sentence||'',source:c.input_source||'Curated learning example',subtitleContext:c.input_subtitle_context||null,imageDataUrl:picture(c),requireComplete:true});validateLearningFields(candidate);
  const grade=await gradeVocabularyCandidate({client,model,fixture:c,candidate});const passed=c.expected_outcome!=='needs_context'&&REFERENCE_CHECKS.every(k=>grade[k]===true);result={id:c.id,outcome:'ready',passed,grade,candidate,ms:Date.now()-start};
 }catch(error){if(isCreditExhausted(error)){halted=true;stopReason='api_credits_exhausted';}result={id:c.id,...classifyEvaluationError(c,error),error:error.message,code:error.code||'',ms:Date.now()-start};}
 results.push(result);completed.add(c.id);save();console.log(JSON.stringify({id:result.id,passed:result.passed,completed:results.length,total:count,error:result.error||null}));
 }}
const concurrency=Math.max(1,Math.min(4,Number(args.get('--concurrency')||2)));await Promise.all(Array.from({length:concurrency},worker));save();if(results.some(r=>!r.passed))process.exitCode=1;
