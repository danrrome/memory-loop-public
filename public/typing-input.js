// One native text input drives the visible letter cells. Native caret, paste,
// Backspace and composition stay intact on desktop and mobile keyboards.
export function createTypingInput(root,{onAnswer,onGiveUp,onContinue}) {
  root.innerHTML=`<label class="typing-entry-label" for="typingAnswerInput">Введи пропущенное слово или выражение</label>
    <div class="typing-entry"><input id="typingAnswerInput" class="typing-real-input" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" inputmode="text" enterkeyhint="done" maxlength="512" aria-describedby="typingFeedback"><div class="typing-cells" aria-hidden="true"></div></div>
    <div id="typingFeedback" class="typing-feedback" role="status" aria-live="polite"></div>
    <div class="typing-actions"><button class="typing-give-up" type="button">Не знаю</button><button class="typing-retry" type="button" hidden>Повторить сохранение</button><button class="typing-next" type="button" hidden>Дальше</button></div>`;
  const label=root.querySelector('label'),input=root.querySelector('input'),cells=root.querySelector('.typing-cells'),feedback=root.querySelector('.typing-feedback'),giveUp=root.querySelector('.typing-give-up'),retry=root.querySelector('.typing-retry'),next=root.querySelector('.typing-next');
  let count=0,letters=[],timer=null,composing=false,locked=false,finished=false,generation=0,retryAction=null;
  const clean=value=>String(value).normalize('NFC').replace(/[^\p{L}\p{N}]/gu,'');
  function paint(){
    const chars=Array.from(input.value),caret=Array.from(input.value.slice(0,input.selectionStart||0)).length;
    letters.forEach((cell,i)=>{cell.textContent=chars[i]||'';cell.classList.toggle('typing-active',document.activeElement===input&&i===Math.min(caret,count-1));});
  }
  function changed(){
    if(composing)return;
    clearTimeout(timer);const caret=clean(input.value.slice(0,input.selectionStart??input.value.length)).length;
    input.value=clean(input.value);input.setSelectionRange(caret,caret);root.classList.remove('typing-wrong');feedback.textContent='';paint();
    if(locked||finished)return;
    const length=Array.from(input.value).length;
    if(length>count){feedback.textContent='Слишком много букв. Удали лишние.';root.classList.add('typing-wrong');return;}
    if(length===count&&count){const version=generation,value=input.value;timer=setTimeout(()=>{if(version===generation&&!locked&&!composing&&!finished&&input.value===value)onAnswer(value);},120);}
  }
  input.addEventListener('input',event=>{if(!event.isComposing)changed();});
  input.addEventListener('compositionstart',()=>{composing=true;clearTimeout(timer);});
  input.addEventListener('compositionend',()=>{composing=false;changed();});
  for(const event of ['keyup','select','selectionchange','focus','blur'])input.addEventListener(event,paint);
  input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(!composing)changed();}});
  cells.addEventListener('click',event=>{
    if(locked||finished)return;
    const clicked=event.target.closest('[data-cell]');const index=Math.min(Number(clicked?.dataset.cell??input.value.length),input.value.length);
    input.focus({preventScroll:true});input.setSelectionRange(index,index<input.value.length?index+1:index);paint();
  });
  giveUp.addEventListener('click',()=>{clearTimeout(timer);if(!locked&&!finished)onGiveUp();});
  retry.addEventListener('click',()=>retryAction?.());next.addEventListener('click',()=>onContinue());
  return {
    start(typing){generation++;clearTimeout(timer);count=typing.cellCount;finished=false;locked=false;retryAction=null;composing=false;input.value='';label.hidden=false;input.readOnly=false;input.hidden=false;cells.hidden=false;root.classList.remove('typing-wrong','typing-correct');feedback.textContent='';retry.hidden=true;next.hidden=true;giveUp.hidden=false;giveUp.disabled=false;letters=[];cells.replaceChildren();
      let index=0;for(const chars of typing.groups){const group=document.createElement('div');group.className='typing-word';for(const char of chars){const cell=document.createElement('span');if(char===null){cell.className='typing-cell';cell.dataset.cell=String(index++);letters.push(cell);}else{cell.className='typing-punctuation';cell.textContent=char;}group.append(cell);}cells.append(group);}paint();
    },
    setBusy(value){locked=value||Boolean(retryAction)||finished;input.readOnly=locked;giveUp.disabled=locked;retry.disabled=value;next.disabled=value;},
    wrong(message){retryAction=null;retry.hidden=true;locked=false;input.readOnly=false;giveUp.disabled=false;feedback.textContent=message||'Неправильно. Попробуй ещё раз.';root.classList.add('typing-wrong');},
    failure(message,callback){feedback.textContent=message;retryAction=callback;retry.hidden=false;input.readOnly=true;giveUp.disabled=true;locked=true;},
    saved(result){label.hidden=true;retryAction=null;finished=true;locked=false;input.readOnly=true;cells.hidden=result.rating===1;input.hidden=result.rating===1;giveUp.hidden=true;retry.hidden=true;next.hidden=false;next.disabled=false;feedback.textContent=result.rating===1?'Засчитано: Забыл. Посмотри правильный ответ.':'Верно · Помню';root.classList.remove('typing-wrong');root.classList.toggle('typing-correct',result.rating===4);},
    reset(){generation++;clearTimeout(timer);input.value='';composing=false;finished=true;input.blur();},
  };
}
