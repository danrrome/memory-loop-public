import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readSubtitle,matchSubtitles,interpretImageStyle,generateVocabularyImage} from '../src/note-media-ai.mjs';
const reply=value=>Response.json({id:'test',object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value),annotations:[]}]}]});
async function mocked(fetchImpl,fn){const oldFetch=globalThis.fetch,oldKey=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-only-media';globalThis.fetch=fetchImpl;try{await fn();}finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;}}
test('no subtitle is not invented; fabricated matches cannot activate an item',async()=>{
  await mocked(async()=>reply({has_subtitles:false,subtitle:''}),async()=>assert.equal(await readSubtitle('data:image/png;base64,AA=='),''));
  await mocked(async()=>reply({matches:[{item_id:'word',image_id:'frame',quote:'Invented caption'}]}),async()=>{
    await assert.rejects(matchSubtitles([{item_id:'word',word:'watering can'}],[{image_id:'frame',subtitle:'She carries a watering can.'}]),/подтверждено/);
  });
});
test('free-form style is sent verbatim and empty interpretation is rejected',async()=>{
  const style='Смешать аниме Наруто, ренессанс и живопись «Три богатыря»';
  await mocked(async(url,options)=>{const body=JSON.parse(options.body);assert.equal(JSON.parse(body.input[0].content[0].text).requested_style,style);return reply({direction:'Distinct art direction.'});},async()=>assert.equal(await interpretImageStyle(style),'Distinct art direction.'));
  await mocked(async()=>reply({direction:''}),async()=>assert.rejects(interpretImageStyle(style),/стиль/));
});
test('same generated result is reused after lost receipt, a new operation can replace it',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'note-media-cache-'));let calls=0;
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBz0AAAAASUVORK5CYII=';
  try{await mocked(async(url,options)=>{calls++;const body=JSON.parse(options.body);assert.equal(body.n,1);assert.match(body.prompt,/No written words/);return Response.json({data:[{b64_json:png}]});},async()=>{
    const args={fields:{word:'watering can',meaning_en:'A container for watering plants.',sentence:'She waters flowers.'},style:'Наруто',direction:'Cel-shaded anime.',nonce:'one-operation',mediaDirectory:dir};
    const first=await generateVocabularyImage(args),replay=await generateVocabularyImage(args);
    assert.equal(first.image,replay.image);assert.equal(calls,1);
    const next=await generateVocabularyImage({...args,nonce:'new-operation'});assert.notEqual(next.image,first.image);assert.equal(calls,2);
  });}finally{rmSync(dir,{recursive:true,force:true});}
});
