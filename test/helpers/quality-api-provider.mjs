// Only loaded by the isolated HTTP regression child. No outbound network.
const reply=value=>Response.json({id:'mock',object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value),annotations:[]}]}]});
globalThis.fetch=async(url,options={})=>{
 const address=String(url);
 if(address.includes('wiktionary.org')||address.includes('wikimedia.org'))return Response.json({query:{pages:[{missing:true}]}});
 if(address.endsWith('/images/generations'))return Response.json({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBz0AAAAASUVORK5CYII='}]});
 if(address.endsWith('/audio/speech'))return new Response(new Uint8Array([73,68,51,0,0,0,0,0,0,0,1]),{headers:{'Content-Type':'audio/mpeg'}});
 if(!address.includes('api.openai.com'))throw Error('Unexpected network in isolated provider');
 const req=JSON.parse(options.body),name=req.text.format.name;
 const hasImage=req.input.some(m=>m.content?.some(c=>c.type==='input_image'));
 const observed=hasImage?'She is pessimistic.':'';
 if(name==='learning_image_style')return reply({direction:'Anime cel shading, expressive linework and a warm coherent palette.'});
 if(name==='visible_subtitle'){const none=req.input.some(m=>m.content?.some(c=>c.image_url?.includes('Tk9fU1VCUw==')));return reply({has_subtitles:!none,subtitle:none?'':'She is pessimistic.'});}
 if(name==='memory_loop_usage_patterns')return reply({usage_patterns:[]});
 if(name==='memory_loop_independent_review'){
  const data=JSON.parse(req.input[0].content[0].text),bad=data.original.word==='ambiguous';
  return reply({status:bad?'needs_context':'approved',sense_evidence:{ambiguous:bad,alternatives_ru:[],decisive_evidence_ru:bad?'':'Изолированный тестовый контекст.'},checks:['sense','part_of_speech','expression','translation','example','evidence','clues','register','details'].map(check=>({check,ok:!bad,reason_ru:''})),issues:[],clarification_ru:bad?'Уточните исходную реплику.':''});
 }
 const word=req.input[0].content[0].text.match(/^Target word or expression: (.+)/)[1];
 if(name==='memory_loop_target_context')return reply({status:'ready',resolved_word:word,resolution_note_ru:'',sentence:`She is <b>${word}</b>.`,sentence_origin:'provided',observed_subtitle:observed,subtitle_target:'',definition_en:'Expecting things to turn out badly.',translation_ru:'Ожидающий плохого исхода.',part_of_speech:'adjective',input_kind:'dialogue',lemma:word,surface_form:word,construction:word,transcription:'/test/',hint_en:'Expecting things to turn out badly in the future.',usage_note_ru:'Описывает ожидание плохого исхода.',context_note_ru:'Говорится о её ожиданиях.',phrase_parts:[],source_title:'',examples:[],synonyms:[]});
 if(name==='memory_loop_dictionary_selection')return reply({resolved_word:word,resolution:'unchanged',resolution_note_ru:'',sentence_origin:'provided',observed_subtitle:observed,hint_en:'Expecting things to turn out badly in the future.',context_sense_id:'',sense_order:[],translations:[],usage_note_ru:'Ожидание плохого исхода.',sentence:`She is <b>${word}</b>.`,generated_senses:[],generated_transcription:'/test/',source_title:''});
 throw Error('Unexpected provider request '+name);
};
