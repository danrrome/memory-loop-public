import test from 'node:test';
import { REVIEW_CHECKS, normalizePartOfSpeech } from '../src/vocabulary-quality.mjs';
import assert from 'node:assert/strict';
import { enrichVocabularyNote, learningTargetInSentence, normalizeLearningSentence } from '../src/ai.mjs';
import { cardSourceForDisplay } from '../src/card-display.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const response = (value, status = 'completed') => { if(value.checks && !Object.hasOwn(value,'sense_evidence')) value={...value,sense_evidence:{ambiguous:false,alternatives_ru:[],decisive_evidence_ru:'Изолированный тестовый контекст.'}}; return Response.json({id:'quality-test',object:'response',status,output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value),annotations:[]}]}]}); };
function decision(word, changes = {}) {
  return {resolved_word:word,resolution:'unchanged',resolution_note_ru:'',sentence_origin:'generated_example',observed_subtitle:'',context_sense_id:'',sense_order:[],translations:[],usage_note_ru:'Учебное значение по контексту.',sentence:`We discussed <b>${word}</b> yesterday.`,generated_senses:[{part_of_speech:'phrase',definition_en:'A clear contextual meaning.',translation_ru:'Понятное значение по контексту.',examples:[`We discussed ${word} yesterday.`],synonyms:[]}],generated_transcription:'/test/',source_title:'',hint_en:'A concise clue that describes the intended meaning naturally.',...changes};
}
async function withProvider(fn, run, { unavailableDictionary = false, review = null } = {}) {
  const oldFetch=globalThis.fetch,oldKey=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='not-a-real-key';
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith('https://en.wiktionary.org/')) {
      if(unavailableDictionary)throw new Error('dictionary offline');
      return Response.json({query:{pages:[{missing:true}]}});
    }
    assert.equal(new URL(String(url)).hostname,'api.openai.com');
    const request=JSON.parse(options.body),name=request.text.format.name;
    if(name==='memory_loop_independent_review')return review ? await review(request) : response({status:'approved',checks:REVIEW_CHECKS.map(check=>({check,ok:true,reason_ru:''})),issues:[],clarification_ru:''});
    if(name==='memory_loop_usage_patterns')return response({usage_patterns:[]});
    if(name==='memory_loop_ai_transcription_fallback')return response({transcription:'/test/'});
    if(name==='memory_loop_quality_hint') return response({hint_en:JSON.parse(request.input).previous_hint});
    assert.ok(['memory_loop_dictionary_selection','memory_loop_target_context'].includes(name));
    const mocked = await fn(request);
    if(name!=='memory_loop_target_context') return mocked;
    const raw=await mocked.clone().json();
    if(raw.status!=='completed') return mocked;
    const value=JSON.parse(raw.output[0].content[0].text),sense=value.generated_senses?.[0]||{};
    return response({status:value.resolution==='uncertain'?'needs_context':'ready',resolved_word:value.resolved_word,resolution_note_ru:value.resolution_note_ru,sentence:value.sentence,sentence_origin:value.sentence_origin,observed_subtitle:value.observed_subtitle,subtitle_target:value.subtitle_target||'',definition_en:sense.definition_en||'A clear contextual meaning.',translation_ru:sense.translation_ru||'Понятное значение.',part_of_speech:normalizePartOfSpeech(sense.part_of_speech||'phrase'),input_kind:value.input_kind||'dialogue',lemma:value.lemma||value.resolved_word,surface_form:value.surface_form||[...normalizeLearningSentence(value.sentence).matchAll(/<b>(.*?)<\/b>/g)].map(m=>m[1]).join(' '),construction:value.construction||value.resolved_word,transcription:value.generated_transcription,hint_en:value.hint_en,usage_note_ru:value.usage_note_ru,context_note_ru:value.context_note_ru??'В этом примере выражение передаёт указанное значение.',phrase_parts:value.phrase_parts??(value.resolved_word.includes(' ')?value.resolved_word.split(/\s+/).map(word=>({word,meaning_ru:'Значение в выражении.'})):[]),source_title:value.source_title,examples:sense.examples||[],synonyms:sense.synonyms||[]});
  };
  try{return await run();}finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;}
}
function target(request){return request.input[0].content[0].text.match(/^Target word or expression: (.+)/)[1];}

test('capture resolves an idiom and returns the full headword with a labelled correction',async()=>{
  const seen=[];
  await withProvider(req=>{
    const word=target(req);seen.push(word);
    return response(word==='merrier'?decision(word,{resolved_word:'the more the merrier',resolution:'expanded',resolution_note_ru:'Устойчивая пословица.',sentence:'<b>The more the merrier</b>.',sentence_origin:'provided'}):decision(word,{sentence:'<b>The more the merrier</b>.',sentence_origin:'provided'}));
  },async()=>{
    const r=await enrichVocabularyNote({word:'merrier',sentence:'The more the merrier.',requireComplete:true});
    assert.deepEqual(seen,['merrier','the more the merrier']);assert.equal(r.word,'the more the merrier');assert.equal(r.original_word,'merrier');assert.doesNotMatch(r.extra,/Уточнение выражения/);assert.ok(r.meaning_ru);
  });
});
test('typo correction accepts the inflected verb of the resolved phrase',async()=>{
  await withProvider(req=>{
    const word=target(req);return response(decision(word,word==='rowe to'?{resolved_word:'row to',resolution:'corrected',sentence:'Have it <b>rowed to</b> the harbour.',sentence_origin:'provided'}:{sentence:'Have it <b>rowed to</b> the harbour.',sentence_origin:'provided'}));
  },async()=>{const r=await enrichVocabularyNote({word:'rowe to',requireComplete:true});assert.equal(r.word,'row to');assert.match(r.sentence,/rowed to/);});
});
test('an unrelated dictionary homonym does not suppress AI fallback for the contextual sense',async()=>{
  await withProvider(req=>response(decision(target(req),{sentence:'The decline was <b>steeper</b>.',sentence_origin:'provided',generated_senses:[{part_of_speech:'adjective',definition_en:'Sharper or greater in slope or rate of change.',translation_ru:'Более крутой или более резкий.',examples:['The decline was steeper.'],synonyms:['sharper']}]})),async()=>{
    const r=await enrichVocabularyNote({word:'steeper',sentence:'The decline was steeper.',requireComplete:true});assert.match(r.meaning_en,/Sharper/);assert.doesNotMatch(r.meaning_en,/vessel/);assert.match(r.extra,/AI made/);
  });
});
test('dictionary outage still permits a complete clearly labelled AI explanation',async()=>{
  await withProvider(req=>response(decision(target(req))),async()=>{
    const r=await enrichVocabularyNote({word:'unlisted quality phrase',requireComplete:true});assert.equal(r.sources.wiktionaryError,true);assert.ok(r.meaning_ru);assert.match(r.extra,/AI made/);
  },{unavailableDictionary:true});
});
test('missing target in subtitles uses an explicitly labelled example and preserves actual visible text',async()=>{
  await withProvider(req=>response(decision(target(req),{observed_subtitle:'and structural teams sign off.',sentence:'The <b>forensic</b> team examined the evidence.'})),async()=>{
    const r=await enrichVocabularyNote({word:'forensic',imageDataUrl:'data:image/png;base64,aW1hZ2UtZml4dHVyZQ==',requireComplete:true});assert.match(r.sentence,/forensic/);assert.match(r.extra,/не дословная цитата/);assert.equal(r.observed_subtitle,'and structural teams sign off.');assert.doesNotMatch(r.extra,/На сохранённом кадре/);
  });
});
test('punctuation-only meanings cannot become a new card',async()=>{
  await withProvider(req=>response(decision(target(req),{generated_senses:[{part_of_speech:'word',definition_en:'.',translation_ru:'.',examples:[],synonyms:[]}]})),async()=>{await assert.rejects(enrichVocabularyNote({word:'unlisted punctuation target',requireComplete:true}),/Карточка не сохранена/);});
});
test('English text in the Russian field is rejected before persistence',async()=>{
  await withProvider(req=>response(decision(target(req),{generated_senses:[{part_of_speech:'word',definition_en:'A real English explanation.',translation_ru:'Still English.',examples:[],synonyms:[]}]})),async()=>{await assert.rejects(enrichVocabularyNote({word:'unlisted language target',requireComplete:true}),/именно на русском/);});
});
test('truncated provider output is not accepted as a complete vocabulary note',async()=>{
  await withProvider(req=>response(decision(target(req)),'incomplete'),async()=>{await assert.rejects(enrichVocabularyNote({word:'unlisted incomplete target',requireComplete:true}),/Карточка не сохранена/);});
});
test('uncertain or invalid resolved words fail without an invented card',async()=>{
  await withProvider(req=>response(decision(target(req),{resolution:'uncertain'})),async()=>{await assert.rejects(enrichVocabularyNote({word:'unlisted uncertain target',requireComplete:true}),/уверенно определить/);});
  let calls=0;
  await withProvider(req=>{calls++;return response(decision(target(req),{resolved_word:'https://example.test/not-a-word',resolution:'corrected'}));},async()=>{await assert.rejects(enrichVocabularyNote({word:'quality alpha',requireComplete:true}),/корректное слово/);assert.equal(calls,1);});
});
test('a URL is rejected before any dictionary or model request',async()=>{
  const oldFetch=globalThis.fetch;let calls=0;globalThis.fetch=()=>{calls++;throw Error('must not send');};
  try{await assert.rejects(enrichVocabularyNote({word:'https://example.test/private-invite?token=not-a-secret',requireComplete:true}),/не ссылку/);assert.equal(calls,0);}finally{globalThis.fetch=oldFetch;}
});
test('target presence allows actual inflections but never trusts arbitrary bold text',()=>{
  assert.equal(learningTargetInSentence('Have it <b>rowed to</b> the harbour.','row to'),true);
  assert.equal(learningTargetInSentence('The <b>unrelated</b> word.','forensic'),false);
  assert.equal(learningTargetInSentence('She is <b>off the dial</b>.','be off the dial'),true);
});

test('generated examples are labelled alongside the source on the card face',()=>{
  assert.equal(cardSourceForDisplay('Film title','<div data-example-origin="generated_example">'), 'Film title<br>Учебный пример · ИИ');
  assert.equal(cardSourceForDisplay('Film title','<div data-example-origin="corrected_context">'), 'Film title<br>Учебный пример');
  assert.equal(cardSourceForDisplay('Film title',''), 'Film title');
});
test('dictionary lookup normalization does not lowercase an unchanged displayed acronym',async()=>{
  await withProvider(req=>response(decision(target(req),{sentence:'This is an <b>FYI</b> message.'})),async()=>{
    const r=await enrichVocabularyNote({word:'FYI',requireComplete:true});assert.equal(r.word,'FYI');
  });
});

test('a clue that reveals the answer cannot be persisted as a complete card',async()=>{
  await withProvider(req=>response(decision(target(req),{hint_en:'A latch is something that is used to latch a door.'})),async()=>{
    await assert.rejects(enrichVocabularyNote({word:'latch',requireComplete:true}),/подсказку без раскрытия ответа/);
  });
});

test('real irregular forms, separated particles and learning placeholders are accepted',()=>{
  for (const [word,sentence] of [['strike down','They were struck down.'],['overcome','She overcame her fear.'],['mull over','Give them time to mull that over.'],['lock out','She locked them out.'],['subject sb/sth to sth','They subjected everyone to a careful search.'],["look down one's nose at",'Do not look down your nose at them.'],['on the verge (of)','She was on the verge of leaving.']]) assert.equal(learningTargetInSentence(sentence,word),true,word);
  assert.equal(learningTargetInSentence('He qualified yesterday.','qualify'),true);
  assert.equal(learningTargetInSentence('He qualifyied yesterday.','qualify'),false);
});

test('provider Markdown is converted to the real cloze markup',()=>{
  assert.equal(normalizeLearningSentence('The decline was **steeper**.'),'The decline was <b>steeper</b>.');
});
test('a sentence with no target highlighting is rejected before the cloze answer can leak',async()=>{
  await withProvider(req=>response(decision(target(req),{sentence:'A forensic team arrived.'})),async()=>{
    await assert.rejects(enrichVocabularyNote({word:'forensic',requireComplete:true}),/выделение изучаемого слова/);
  });
});

test('a real dictionary ID cannot replace the independently understood space-vessel meaning',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'memory-loop-sense-')),old=process.env.OEWN_DATABASE_PATH;
  const file=join(dir,'dictionary.sqlite'),db=new DatabaseSync(file);
  db.exec(`CREATE TABLE lemmas(lemma TEXT,part_of_speech TEXT,sense_id TEXT,synset_id TEXT,sense_order INTEGER,pronunciations_json TEXT,lookup_key TEXT);
    CREATE TABLE synsets(id TEXT,part_of_speech TEXT,definitions_json TEXT,examples_json TEXT,members_json TEXT);
    INSERT INTO lemmas VALUES('vessel','noun','vessel:water','water',0,'[]','vessel');
    INSERT INTO synsets VALUES('water','noun','["A craft designed only for water transportation."]','[]','[]');`);db.close();process.env.OEWN_DATABASE_PATH=file;
  try{await withProvider(req=>response(decision('vessel',{sentence:'The evacuation <b>vessel</b> left the planet.',sentence_origin:'provided',context_sense_id:'vessel:water',sense_order:['vessel:water'],translations:[{sense_id:'vessel:water',text_ru:'Водное судно.'}],generated_senses:[{part_of_speech:'noun',definition_en:'A spacecraft carrying people away from danger.',translation_ru:'Эвакуационный космический корабль.',examples:[],synonyms:['spacecraft']}]})),async()=>{
    const r=await enrichVocabularyNote({word:'vessel',sentence:'The evacuation vessel left the planet.',requireComplete:true});
    assert.equal(r.meaning_en,'A spacecraft carrying people away from danger.');assert.equal(r.meaning_ru,'Эвакуационный космический корабль.');assert.match(r.extra,/water transportation/);assert.match(r.extra,/контекстное объяснение подготовлено ИИ/);
  });}finally{if(old===undefined)delete process.env.OEWN_DATABASE_PATH;else process.env.OEWN_DATABASE_PATH=old;rmSync(dir,{recursive:true,force:true});}
});

test('a misspelled target is reread against actual subtitle evidence before saving',async()=>{
  let reads=0;const visible='The subsequent concealment of the facts.';
  await withProvider(req=>{
    const context=req.text.format.name==='memory_loop_target_context';if(context)reads++;
    const fixed=!context||reads>1;
    if(context&&reads===2)assert.match(req.instructions,/Repair diagnostics/);
    return response(decision(fixed?'subsequent':'subsuquent',{resolved_word:fixed?'subsequent':'subsuquent',sentence:fixed?'The <b>subsequent</b> concealment of the facts.':'The <b>subsuquent</b> concealment of the facts.',sentence_origin:'subtitle',observed_subtitle:visible,subtitle_target:'subsequent'}));
  },async()=>{
    const r=await enrichVocabularyNote({word:'subsuquent',imageDataUrl:'data:image/png;base64,aW1hZ2U=',requireComplete:true});assert.equal(r.word,'subsequent');assert.equal(reads,2);assert.match(r.sentence,/<b>subsequent<\/b>/);
  });
});

test('a fabricated quote is rejected after one bounded reread',async()=>{
  let reads=0;
  await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision('vessel',{sentence:'The <b>vessel</b> has landed.',sentence_origin:'subtitle',observed_subtitle:'The vessel is missing.',subtitle_target:'vessel'}));},async()=>{
    await assert.rejects(enrichVocabularyNote({word:'vessel',imageDataUrl:'data:image/png;base64,aW1hZ2U=',requireComplete:true}),/исходной реплике/);assert.equal(reads,2);
  });
});

test('a model cannot label an invented image quote when no image was supplied',async()=>{
  await withProvider(req=>response(decision('vessel',{sentence:'The <b>vessel</b> has landed.',sentence_origin:'subtitle',observed_subtitle:'The vessel has landed.',subtitle_target:'vessel'})),async()=>{
    await assert.rejects(enrichVocabularyNote({word:'vessel',requireComplete:true}),/исходной реплике/);
  });
});

test('one visible selected word can expand to an idiom supported by the full subtitle',async()=>{
  await withProvider(req=>response(decision('the more the merrier',{resolved_word:'the more the merrier',sentence:'<b>The more the merrier</b>.',sentence_origin:'subtitle',observed_subtitle:'The more the merrier.',subtitle_target:'merrier'})),async()=>{
    const r=await enrichVocabularyNote({word:'merrier',imageDataUrl:'data:image/png;base64,aW1hZ2U=',requireComplete:true});assert.equal(r.word,'the more the merrier');assert.equal(r.sentence_origin,'subtitle');
  });
});

test('a valid but mistyped dictionary word can be corrected using an unambiguous visible subtitle',async()=>{
  await withProvider(req=>response(decision('smarm',{resolved_word:'smarm',sentence:'Please put aside your <b>smarm</b> and speak honestly.',sentence_origin:'subtitle',observed_subtitle:'Please put aside your smarm and speak honestly.',subtitle_target:'smarm',generated_senses:[{part_of_speech:'noun',definition_en:'Insincere flattery used to win favour.',translation_ru:'Приторная лесть, елейность.',examples:[],synonyms:['flattery']}]})),async()=>{
    const r=await enrichVocabularyNote({word:'swarm',imageDataUrl:'data:image/png;base64,aW1hZ2U=',requireComplete:true});assert.equal(r.word,'smarm');assert.match(r.meaning_ru,/лесть/);assert.doesNotMatch(r.meaning_en,/crowd/);
  });
});

test('contextual learning copy keeps the figurative explanation but never displays correction history',async()=>{
  await withProvider(req=>response(decision('smarm',{resolved_word:'smarm',resolution_note_ru:'Swarm было опечаткой; исправлено на smarm.',context_note_ru:'Sheathe your smarm — образно прибереги свою елейность.',usage_note_ru:'Smarm обозначает неискреннюю, приторную лесть.',sentence:'Please sheathe your <b>smarm</b>.',sentence_origin:'provided'})),async()=>{
    const r=await enrichVocabularyNote({word:'swarm',sentence:'Please sheathe your smarm.',requireComplete:true});
    assert.equal(r.word,'smarm');assert.match(r.extra,/Значение и употребление по контексту/);assert.match(r.extra,/Sheathe your smarm/);assert.doesNotMatch(r.extra,/опечат|исправлено|Уточнение выражения|Пояснение:|Swarm/i);
  });
});

test('editorial history in learner notes is reread rather than persisted',async()=>{
  let attempts=0;
  await withProvider(req=>{const isContext=req.text.format.name==='memory_loop_target_context';if(isContext)attempts++;return response(decision('smarm',{context_note_ru:isContext&&attempts===1?'Swarm было опечаткой.':'В реплике говорящий просит прекратить притворную лесть.'}));},async()=>{
    const r=await enrichVocabularyNote({word:'smarm',requireComplete:true});assert.equal(attempts,2);assert.doesNotMatch(r.extra,/опечат/);assert.match(r.extra,/прекратить притворную лесть/);
  });
});

test('a complete card always requires a Russian explanation of this example',async()=>{
  await withProvider(req=>response(decision(target(req),{context_note_ru:''})),async()=>{
    await assert.rejects(enrichVocabularyNote({word:'smarm',requireComplete:true}),/объяснение значения/);
  });
});

test('opt retains for with a noun and to with an infinitive',async()=>{
  for(const [particle,sentence]of [['for','We opt for vanilla.'],['to','We opt to leave early.']]){
    let reads=0;
    await withProvider(req=>{const context=req.text.format.name==='memory_loop_target_context';if(context)reads++;const expanded=!context||reads>1;return response(decision(expanded?'opt '+particle:'opt',{resolved_word:expanded?'opt '+particle:'opt',sentence:sentence.replace(expanded?'opt '+particle:'opt',s=>'<b>'+s+'</b>'),sentence_origin:'provided'}));},async()=>{
      const r=await enrichVocabularyNote({word:'opt',sentence,requireComplete:true});assert.equal(r.word,'opt '+particle);assert.match(r.sentence,new RegExp('<b>opt '+particle+'</b>'));assert.equal(reads,2);
    });
  }
});

test('multiword entries show each component and retry missing prepositions',async()=>{
  const word='speckled with yellow buttercups';
  const parts=[{word:'speckled',meaning_ru:'усеянный мелкими пятнами'},{word:'with',meaning_ru:'предлог: чем усеяна поверхность'},{word:'yellow',meaning_ru:'жёлтыми'},{word:'buttercups',meaning_ru:'лютиками, множественное число'}];
  let reads=0;
  await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision(word,{phrase_parts:reads===1?parts.filter(p=>p.word!=='with'):parts,sentence:'The meadow was <b>speckled with yellow buttercups</b>.',sentence_origin:'provided'}));},async()=>{
    const r=await enrichVocabularyNote({word,sentence:'The meadow was speckled with yellow buttercups.',requireComplete:true});
    assert.equal(reads,2);assert.equal(r.word,word);assert.match(r.extra,/Разбор выражения по словам/);
    for(const part of parts){assert.ok(r.extra.includes(`<strong>${part.word}</strong>`));assert.ok(r.extra.includes(part.meaning_ru));}
  });
});

test('a phrase cannot silently save without explaining its component words',async()=>{
  await withProvider(req=>response(decision('pick out',{phrase_parts:[]})),async()=>{
    await assert.rejects(enrichVocabularyNote({word:'pick out',requireComplete:true}),/Разберите каждое слово/);
  });
});


test('separated phrase components never reorder the supplied sentence',async()=>{
 const sentence='You can toss the scraps into the compost bin.';let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision('toss into',{sentence:reads===1?'You can <b>toss into</b> the scraps the compost bin.':'You can <b>toss</b> the scraps <b>into</b> the compost bin.',sentence_origin:'corrected_context'}));},async()=>{
   const r=await enrichVocabularyNote({word:'toss into',sentence,requireComplete:true});assert.equal(reads,2);assert.equal(r.sentence.replace(/<[^>]+>/g,''),sentence);assert.match(r.sentence,/<b>toss<\/b> the scraps <b>into<\/b>/);
 });
});

test('usage explanations must include Russian',async()=>{
 await withProvider(req=>response(decision('knuckles',{usage_note_ru:'Usually used in the plural for the finger joints.'})),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'knuckles',requireComplete:true}),/по-русски/);
 });
});

test('Russian reverse clue cannot contain the English answer or its forms',async()=>{
 let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision('pessimistic',{generated_senses:[{part_of_speech:'adjective',definition_en:'Expecting bad outcomes.',translation_ru:reads===1?'Если человек pessimistic, он ожидает худшего.':'Ожидающий плохого исхода.',examples:[],synonyms:[]}]}));},async()=>{
  const r=await enrichVocabularyNote({word:'pessimistic',requireComplete:true});assert.equal(reads,2);assert.doesNotMatch(r.meaning_ru,/pessimistic/i);
 });
 await withProvider(req=>response(decision('steer',{generated_senses:[{part_of_speech:'verb',definition_en:'Control the direction.',translation_ru:'Направлять с помощью steering wheel.',examples:[],synonyms:[]}]})),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'steer',requireComplete:true}),/REVERSE/);
 });
});

test('a sound caption remains a valid teaching context without an invented sentence',async()=>{
 await withProvider(req=>{assert.doesNotMatch(req.instructions,/not teaching examples|not a learning sentence/);return response(decision('chuckles',{sentence:'(<b>CHUCKLES</b>)',sentence_origin:'provided',context_note_ru:'Слышен тихий негромкий смешок.',generated_senses:[{part_of_speech:'verb',definition_en:'Laughs quietly.',translation_ru:'Негромко посмеивается.',examples:[],synonyms:[]}]}));},async()=>{
  const r=await enrichVocabularyNote({word:'chuckles',sentence:'(CHUCKLES)',requireComplete:true});assert.equal(r.sentence,'(<b>CHUCKLES</b>)');assert.match(r.extra,/тихий негромкий смешок/);assert.doesNotMatch(r.extra,/data-example-origin="generated_example"/);
 });
});


test('invented example replacing a sound-only cue is retried before saving',async()=>{
 let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision('chuckles',{sentence:reads===1?'He <b>chuckles</b> quietly.':'(<b>CHUCKLES</b>)',sentence_origin:reads===1?'generated_example':'provided'}));},async()=>{
  const r=await enrichVocabularyNote({word:'chuckles',sentence:'(CHUCKLES)',requireComplete:true});assert.equal(reads,2);assert.equal(r.sentence,'(<b>CHUCKLES</b>)');
 });
});

function reviewResponse(status='approved',issues=[]){return response({status,checks:REVIEW_CHECKS.map(check=>({check,ok:status==='approved',reason_ru:''})),issues,clarification_ru:status==='needs_context'?'Нужна соседняя реплика.':''});}

test('an independent reviewer sees original evidence and the final card, then stamps approval',async()=>{
 let reviews=0;
 await withProvider(req=>response(decision('bid',{generated_senses:[{part_of_speech:'noun',definition_en:'An attempt to achieve something.',translation_ru:'Попытка.',examples:[],synonyms:[]}],sentence:'She makes a <b>bid</b> for the post.',sentence_origin:'provided'})),async()=>{
  const r=await enrichVocabularyNote({word:'bid',sentence:'She makes a bid for the post.',requireComplete:true});assert.equal(reviews,1);assert.equal(r.grammar.part_of_speech,'noun');assert.equal(r.quality_review.status,'approved');assert.equal(r.quality_review.attempts,1);
 },{review:req=>{reviews++;const data=JSON.parse(req.input[0].content[0].text);assert.equal(data.original.word,'bid');assert.equal(data.original.sentence,'She makes a bid for the post.');assert.equal(data.candidate.grammar.surface_form,'bid');assert.equal(data.candidate.sentence_origin,'provided');assert.equal(data.candidate.meaning_ru,'Попытка.');return reviewResponse();}});
});

test('semantic disagreement repairs against the original input before accepting a card',async()=>{
 let contexts=0,reviews=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context'){contexts++;if(contexts===2)assert.match(req.instructions,/существительное/);}if(req.text.format.name==='memory_loop_dictionary_selection'&&contexts===2)assert.match(req.instructions,/существительное/);return response(decision('bid',{generated_senses:[{part_of_speech:'noun',definition_en:'An attempt to achieve something.',translation_ru:contexts===1?'Пытаться.':'Попытка.',examples:[],synonyms:[]}]}));},async()=>{
  const r=await enrichVocabularyNote({word:'bid',requireComplete:true});assert.equal(contexts,2);assert.equal(reviews,2);assert.equal(r.meaning_ru,'Попытка.');assert.equal(r.quality_review.attempts,2);
 },{review:()=>++reviews===1?reviewResponse('revise',[{field:'meaning_ru',instruction_ru:'Это существительное: используйте перевод попытка.'}]):reviewResponse()});
});

test('unresolved review and missing context cannot produce an approved result',async()=>{
 let reviews=0;
 await withProvider(req=>response(decision('bid')),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'bid',requireComplete:true}),e=>e.statusCode===422&&e.code==='VOCABULARY_QUALITY_REJECTED');assert.equal(reviews,2);
 },{review:()=>{reviews++;return reviewResponse('revise',[{field:'meaning_ru',instruction_ru:'Значение не соответствует примеру.'}]);}});
 await withProvider(req=>response(decision('inscribe')),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'inscribe',requireComplete:true}),e=>e.code==='VOCABULARY_CONTEXT_REQUIRED'&&/соседняя реплика/.test(e.message));
 },{review:()=>reviewResponse('needs_context')});
});

test('a reviewer cannot approve by omitting criteria or reporting contradictory failures',async()=>{
 for(const checks of [[],REVIEW_CHECKS.map(check=>({check,ok:check!=='sense',reason_ru:''}))]){
  await withProvider(req=>response(decision('bid')),async()=>{
   await assert.rejects(enrichVocabularyNote({word:'bid',requireComplete:true}),/Проверяющий ИИ/);
  },{review:()=>response({status:'approved',checks,issues:[],clarification_ru:''})});
 }
});

test('exhausted API credits stop immediately without retries, fallbacks or review calls',async()=>{
 const oldFetch=globalThis.fetch,oldKey=process.env.OPENAI_API_KEY;let calls=0;process.env.OPENAI_API_KEY='test-only';
 globalThis.fetch=async()=>{calls++;return Response.json({error:{message:'You have no credits remaining.',type:'insufficient_quota',code:'insufficient_quota'}},{status:429});};
 try{await assert.rejects(enrichVocabularyNote({word:'bid',requireComplete:true}),e=>e.code==='VOCABULARY_PROVIDER_CREDITS'&&e.statusCode===503);assert.equal(calls,1);}
 finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;}
});

test('русское повторение ответа исправляется до независимой проверки',async()=>{
 let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;if(reads===2&&req.text.format.name==='memory_loop_target_context')assert.match(req.instructions,/заимствования/);return response(decision('paradox',{generated_senses:[{part_of_speech:'noun',definition_en:'A seemingly contradictory situation that may be true.',translation_ru:reads===1?'Парадокс.':'Кажущееся противоречие, которое может оказаться верным.',examples:[],synonyms:[]}]}));},async()=>{
  const r=await enrichVocabularyNote({word:'paradox',requireComplete:true});assert.equal(reads,2);assert.doesNotMatch(r.meaning_ru,/парадокс/i);assert.equal(r.quality_review.status,'approved');
 });
});

test('полная конструкция восстанавливается без перестановки наречия',async()=>{
 let reads=0;
 const sentence='Soldiers treading heavily in your footsteps.';
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;if(reads===2&&req.text.format.name==='memory_loop_target_context')assert.match(req.instructions,/полную конструкцию/);return response(decision(reads===1?'treading':"tread in someone's footsteps",{sentence:reads===1?'Soldiers <b>treading</b> heavily in your footsteps.':'Soldiers <b>treading</b> heavily <b>in your footsteps</b>.',sentence_origin:'provided'}));},async()=>{
  const r=await enrichVocabularyNote({word:'treading',sentence,requireComplete:true});assert.equal(reads,2);assert.equal(r.word,"tread in someone's footsteps");assert.equal(r.sentence.replace(/<[^>]+>/g,''),sentence);assert.equal(r.grammar.surface_form,'treading in your footsteps');
 });
});

test('повторный отказ от полной конструкции не сохраняет короткую карточку',async()=>{
 let reads=0;
 await withProvider(()=>{reads++;return response(decision('cope',{sentence:'She <b>copes</b> with pressure.',sentence_origin:'provided'}));},async()=>{
  await assert.rejects(enrichVocabularyNote({word:'cope',sentence:'She copes with pressure.',requireComplete:true}),/полную конструкцию cope with/);assert.equal(reads,2);
 });
});

test('разбор компонентов получает точный список слов заголовка для исправления',async()=>{
 let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;if(reads===2&&req.text.format.name==='memory_loop_target_context')assert.match(req.instructions,/Ожидаемые слова/);return response(decision('cope with',{sentence:'She <b>copes with</b> pressure.',sentence_origin:'provided',phrase_parts:[{word:reads===1?'copes':'cope',meaning_ru:'справляться'},{word:'with',meaning_ru:'с'}]}));},async()=>{
  const r=await enrichVocabularyNote({word:'cope',sentence:'She copes with pressure.',requireComplete:true});assert.equal(reads,2);assert.equal(r.word,'cope with');
 });
});

test('схема независимой проверки требует девять именованных критериев',async()=>{
 await withProvider(req=>response(decision('bid')),async()=>{
  const r=await enrichVocabularyNote({word:'bid',requireComplete:true});assert.equal(r.quality_review.status,'approved');
 },{review:req=>{const checks=req.text.format.schema.properties.checks;assert.equal(checks.type,'object');assert.deepEqual(checks.required,REVIEW_CHECKS);return response({status:'approved',checks:Object.fromEntries(REVIEW_CHECKS.map(check=>[check,{ok:true,reason_ru:''}])),issues:[],clarification_ru:''});}});
});

test('генератор и проверяющий согласуют транскрипцию с заголовком, а не формой примера',async()=>{
 await withProvider(req=>{assert.match(req.instructions,/IPA for resolved_word/);return response(decision('bid'));},async()=>{
  await enrichVocabularyNote({word:'bid',requireComplete:true});
 },{review:req=>{assert.match(req.instructions,/not the inflected surface_form/);return reviewResponse();}});
});

test('лишний артикль исправляется моделью без изменения исходного предложения',async()=>{
 let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision('umbrella',{sentence:reads===1?'Take <b>an umbrella</b>.':'Take an <b>umbrella</b>.',sentence_origin:'provided'}));},async()=>{
  const r=await enrichVocabularyNote({word:'umbrella',sentence:'Take an umbrella.',requireComplete:true});assert.equal(reads,2);assert.equal(r.sentence,'Take an <b>umbrella</b>.');assert.equal(r.grammar.surface_form,'umbrella');
 });
});

test('неоднозначный разбор возвращает запрос контекста с кодом 422',async()=>{
 await withProvider(req=>response(decision(target(req),{resolution:'uncertain'})),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'wade in',sentence:'She waded in.',requireComplete:true}),error=>error.statusCode===422&&error.code==='VOCABULARY_CONTEXT_REQUIRED');
 });
});

test('цитата-доказательство разделённого выражения включает промежуточные слова',async()=>{
 let reads=0;
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')reads++;return response(decision('hinge on',{sentence:'They <b>hinge</b> their hopes <b>on</b> the result.',sentence_origin:'subtitle',observed_subtitle:'They hinge their hopes on the result.',subtitle_target:reads===1?'hinge on':'hinge their hopes on'}));},async()=>{
  const r=await enrichVocabularyNote({word:'hinge',imageDataUrl:'data:image/png;base64,aW1hZ2UtZml4dHVyZQ==',requireComplete:true});assert.equal(reads,1);assert.equal(r.word,'hinge on');assert.equal(r.grammar.surface_form,'hinge on');assert.equal(r.sentence,'They <b>hinge</b> their hopes <b>on</b> the result.');
 });
});

test('модель не заполняет повторно технические поля выделения',async()=>{
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context'){assert.equal(req.text.format.schema.properties.surface_form,undefined);assert.equal(req.text.format.schema.properties.subtitle_target,undefined);}return response(decision('umbrella',{sentence:'Take an <b>umbrella</b>.',surface_form:'an umbrella',sentence_origin:'provided'}));},async()=>{
  const r=await enrichVocabularyNote({word:'umbrella',sentence:'Take an umbrella.',requireComplete:true});assert.equal(r.grammar.surface_form,'umbrella');
 });
});

test('признанная неоднозначность не превращается в сохранённую карточку',async()=>{
 await withProvider(req=>response(decision('ambiguous')),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'ambiguous',sentence:'An unclear line.',requireComplete:true}),error=>error.code==='VOCABULARY_CONTEXT_REQUIRED');
 },{review:()=>response({status:'approved',checks:REVIEW_CHECKS.map(check=>({check,ok:true,reason_ru:''})),issues:[],clarification_ru:'',sense_evidence:{ambiguous:true,alternatives_ru:['Буквальное действие.','Переносное вмешательство.'],decisive_evidence_ru:''}})});
});

test('уверенная догадка модели не обходит обязательное уточнение короткой реплики',async()=>{
 await withProvider(()=>response(decision('wade in',{sentence:'She <b>waded in</b>.',sentence_origin:'provided'})),async()=>{
  await assert.rejects(enrichVocabularyNote({word:'wade in',sentence:'She waded in.',requireComplete:true}),error=>error.code==='VOCABULARY_CONTEXT_REQUIRED');
 });
});

test('проверяющий оценивает содержимое оборота без служебной HTML-разметки',async()=>{
 await withProvider(req=>response(decision('bid')),async()=>{await enrichVocabularyNote({word:'bid',requireComplete:true});},
 {review:req=>{const data=JSON.parse(req.input[0].content[0].text);assert.doesNotMatch(data.candidate.extra,/<(?:section|div)\b/i);assert.ok(data.candidate.extra.length);return reviewResponse();}});
});

test('automatic neighbouring cues resolve the meaning without extra learner text',async()=>{
 const subtitles={version:1,time:12,source:'text-track',language:'en',cues:[{text:'The river is cold.',start:8,end:10,relation:'previous'},{text:'She waded in.',start:10,end:14,relation:'current'},{text:'The water reached her knees.',start:14,end:18,relation:'next'}]};
 await withProvider(req=>{if(req.text.format.name==='memory_loop_target_context')assert.match(req.input[0].content[0].text,/The river is cold/);return response(decision('wade in',{sentence:'She <b>waded in</b>.',sentence_origin:'provided',generated_senses:[{part_of_speech:'verb',definition_en:'To enter water by walking.',translation_ru:'Войти в воду вброд.',examples:[],synonyms:[]}]}));},async()=>{
  const r=await enrichVocabularyNote({word:'wade in',subtitleContext:subtitles,requireComplete:true});assert.equal(r.sentence,'She <b>waded in</b>.');assert.equal(r.subtitle_context.cues.length,3);assert.equal(r.observed_subtitle,'');
 },{review:req=>{const data=JSON.parse(req.input[0].content[0].text);assert.equal(data.original.sentence,'She waded in.');assert.equal(data.original.subtitle_context.cues[0].text,'The river is cold.');return reviewResponse();}});
});
