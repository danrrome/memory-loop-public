// Настройки загружаются с сервера при открытии. Устаревший ответ не меняет
// экран, если пользователь уже вернулся к колодам.
export function createAppSettingsView({root, request, onBack, onSaved}) {
  const form=root.querySelector('form'), input=root.querySelector('#againDelayMinutes');
  const error=root.querySelector('#appSettingsError'), status=root.querySelector('#appSettingsStatus');
  const save=form.querySelector('[type="submit"]');
  let revision=0, pendingSave=null;
  for (const button of root.querySelectorAll('[data-settings-back]')) button.addEventListener('click',onBack);
  const message = failure => failure.status ? failure.message : 'Не удалось связаться с сервером. Проверь подключение и открой настройки ещё раз.';
  async function open() {
    const token=++revision;input.disabled=true;save.disabled=true;input.value='';error.textContent='';status.textContent='Загружаю настройки…';
    try {
      // Если уже нажато «Сохранить», повторное открытие дождётся этого запроса.
      if (pendingSave) await pendingSave.catch(()=>{});
      if (token!==revision) return;
      const payload=await request('/api/settings',{cache:'no-store'});
      if (token!==revision) return;
      input.value=String(payload.settings.againDelayMinutes);input.disabled=false;save.disabled=false;status.textContent='';
    } catch(failure) {if(token===revision){status.textContent='';error.textContent=message(failure);}}
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(pendingSave||root.hidden||!form.reportValidity())return;
    const token=revision;save.disabled=true;input.disabled=true;error.textContent='';status.textContent='Сохраняю…';
    const work=request('/api/settings',{method:'PUT',body:JSON.stringify({againDelayMinutes:Number(input.value)})});pendingSave=work;
    try {const payload=await work;if(token===revision)onSaved(payload.settings);}
    catch(failure){if(token===revision)error.textContent=message(failure);}
    finally{if(pendingSave===work)pendingSave=null;if(token===revision){status.textContent='';input.disabled=false;save.disabled=false;}}
  });
  return {open,close(){revision++;status.textContent='';}};
}
