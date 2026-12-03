(() => {
  // Fragments never reach the web server. Remove them before any network call
  // and keep the single-use setup capability/recovery token only in memory.
  const params = new URLSearchParams(location.hash.slice(1));
  let credential = location.pathname === '/auth/mail-setup' ? params.get('setup') : params.get('access_token');
  history.replaceState(null, '', location.pathname);
  const form=document.getElementById('form'),input=document.getElementById('value'),
    status=document.getElementById('status'),button=document.getElementById('submit'),
    label=document.getElementById('label'),intro=document.getElementById('intro');
  const setup=location.pathname==='/auth/mail-setup',reset=location.pathname==='/auth/recovered';
  if(setup||reset){input.type='password';input.autocomplete='new-password';input.minLength=setup?15:8;input.maxLength=setup?256:128;
    label.textContent=setup?'Почтовый ключ Brevo':'Новый пароль приложения';button.textContent=setup?'Сохранить ключ':'Сохранить пароль';
    intro.textContent=setup?'Ключ будет передан только на сервер Memory Loop. Не отправляйте его в чат.':'Придумайте новый пароль для Memory Loop, минимум 8 символов.';
    if(!credential){form.hidden=true;status.textContent='Нужна свежая защищённая ссылка.';}
  }else{intro.textContent='Введите почту своего аккаунта. По кнопке отправим ссылку для выбора нового пароля.';button.textContent='Отправить письмо';}
  form.addEventListener('submit',async event=>{
    event.preventDefault();button.disabled=true;status.textContent='Подождите…';
    try{
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
      let response;
      try{response=await fetch('/auth/api/'+(setup?'mail-setup':reset?'reset':'recover'),{method:'POST',credentials:'omit',cache:'no-store',signal:controller.signal,
        headers:{'Content-Type':'application/json',...(setup?{Authorization:'Bearer '+credential}:{})},
        body:JSON.stringify(setup?{password:input.value}:reset?{password:input.value,accessToken:credential}:{email:input.value})});
        if(!response.ok)throw Error('request failed');await response.json();
      }finally{clearTimeout(timer);}
      input.value='';credential=null;form.hidden=true;
      status.textContent=setup?'Ключ сохранён. Настройку продолжит Codex.':reset?'Пароль сохранён, почта подтверждена. Сообщите Codex, что готово.':'Если адрес подходит, письмо отправлено. Откройте ссылку в письме.';
    }catch{status.textContent='Не удалось завершить. Проверьте соединение и попробуйте снова.';button.disabled=false;}
  });
})();
