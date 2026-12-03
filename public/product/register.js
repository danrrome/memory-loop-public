(() => {
  "use strict";
  // Erase provider fragments before any request or interaction. Tokens never go
  // into browser storage, a query string, a link, or diagnostic output.
  const fragment = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const callback = location.pathname === "/auth/confirmed" || fragment.has("access_token") || fragment.has("error") || query.has("error");
  let token = fragment.get("access_token");
  const invalid = fragment.has("error") || query.has("error");
  history.replaceState(null, "", callback ? "/auth/confirmed" : "/auth/register");
  window.addEventListener("hashchange", () => { if (location.hash) location.reload(); });
  for (const key of [...fragment.keys()]) fragment.delete(key);
  const form = document.querySelector("#registration");
  const message = document.querySelector("#message");
  const resend = document.querySelector("#resend");
  const button = form.querySelector("button");
  let waiting = false, email = "", cooldownUntil = 0;
  const errors = {
    RATE_LIMITED: "Слишком много попыток. Подожди немного перед повторной отправкой.",
    PROVIDER_REJECTED: "Письмо не удалось отправить. Проверь почту и попробуй позже.",
    PROVIDER_UNAVAILABLE: "Сервис входа временно недоступен. Попробуй позже.",
  };
  async function post(path, body) {
    let response, data;
    try {
      response = await fetch(path, { method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
      data = await response.json();
    } catch { throw Error("Ответ сервера не получен. Письмо могло быть отправлено — проверь почту перед повтором."); }
    if (!response.ok) throw Error(errors[data.error] || "Действие не выполнено. Попробуй позже.");
    return data;
  }
  function cooldown() {
    cooldownUntil = Date.now() + 60000;
    resend.hidden = false;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      resend.disabled = waiting || seconds > 0;
      resend.textContent = seconds ? `Отправить повторно через ${seconds} с` : "Отправить письмо повторно";
      if (seconds) setTimeout(tick, 1000);
    };
    tick();
  }
  function clearPasswords() { form.elements.password.value = ""; form.elements.repeat.value = ""; }
  window.addEventListener("pagehide", clearPasswords);
  if (callback) {
    form.hidden = true;
    document.querySelector("#heading").textContent = "Подтверждение почты";
    document.querySelector("#description").textContent = "";
    document.querySelector("#back").hidden = false;
    if (invalid || !token) { message.textContent = "Ссылка недействительна или её срок истёк. Запроси новое письмо на странице регистрации."; token = null; return; }
    message.textContent = "Проверяем подтверждение…";
    const operation = post("/auth/api/confirm", { accessToken: token });
    token = null;
    void operation.then(data => {
      if (data.confirmed !== true) throw Error();
      message.textContent = "Почта подтверждена. Аккаунт Memory Loop создан. Можно закрыть эту страницу.";
    }).catch(() => { message.textContent = "Не удалось проверить подтверждение. Если ссылка уже использована, сообщи об этом при настройке приложения. Пароль или код присылать не нужно."; });
    return;
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (waiting) return;
    if (form.elements.password.value !== form.elements.repeat.value) { message.textContent = "Пароли не совпадают."; return; }
    email = form.elements.email.value.trim();
    const body = { email, password: form.elements.password.value };
    clearPasswords(); waiting = true; button.disabled = true; message.textContent = "Отправляем письмо подтверждения…";
    try {
      await post("/auth/api/signup", body);
      message.textContent = "Если адрес доступен для регистрации в закрытой версии, письмо отправлено. Открой почту и нажми ссылку подтверждения. Проверь также папку «Спам».";
      cooldown();
    } catch (error) { message.textContent = error.message || "Ответ не получен. Письмо могло быть отправлено — проверь почту перед повтором."; }
    finally { body.password = ""; waiting = false; button.disabled = false; }
  });
  resend.addEventListener("click", async () => {
    if (waiting || Date.now() < cooldownUntil || !email) return;
    waiting = true; resend.disabled = true;
    try { await post("/auth/api/resend", { email }); message.textContent = "Если подтверждение ещё требуется, новое письмо отправлено."; cooldown(); }
    catch (error) { message.textContent = error.message; }
    finally { waiting = false; resend.disabled = Date.now() < cooldownUntil; }
  });
})();
