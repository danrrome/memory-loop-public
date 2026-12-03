import { setSession, productRequest } from "./session.js";
const main = document.querySelector("main"),
  header = document.querySelector(".app-header");
main.hidden = true;
header.hidden = true;
const auth = document.createElement("section");
auth.className = "app-shell";
auth.innerHTML =
  '<div class="page-heading"><div><p class="eyebrow">Memory Loop</p><h1>Вход в аккаунт</h1></div></div><form id="accountLogin" class="create-deck-form"><label>Почта<input name="email" type="email" autocomplete="username" required maxlength="254"></label><label>Пароль<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label><button class="button button-primary" type="submit">Войти</button><p id="accountStatus" role="status"></p></form>';
document.body.append(auth);
const status = auth.querySelector("#accountStatus"),
  form = auth.querySelector("form"),
  button = form.querySelector("button"),
  logout = document.createElement("button");
const preparing = document.createElement("section");
preparing.id = "accountPreparing";
preparing.hidden = true;
preparing.innerHTML = '<h2>Вход выполнен</h2><p>Готовим перенос вашей коллекции. Карточки появятся здесь после завершения переноса.</p>';
auth.append(preparing);
logout.className = "header-button";
logout.textContent = "Выйти";
document.querySelector(".header-actions").append(logout);
let loaded = false,
  attempt = 0,
  closing = false;
const channel =
  typeof BroadcastChannel === "function"
    ? new BroadcastChannel("memory-loop-account")
    : null;
function clear() {
  setSession(null);
  main.hidden = true;
  header.hidden = true;
  auth.hidden = false;
  preparing.hidden = true;
  form.hidden = false;
  form.password.value = "";
  window.dispatchEvent(new Event("memory-loop:account-clear"));
}
async function accept(session, expectedAttempt) {
  if (expectedAttempt !== attempt || closing) return false;
  setSession(session);
  const readinessResponse = await fetch("/api/v1/ready", { credentials: "same-origin", cache: "no-store", redirect: "error" });
  if (!readinessResponse.ok) throw Error("Сервер готовится к работе. Повторите вход позже.");
  const readiness = await readinessResponse.json();
  if (expectedAttempt !== attempt || closing) return false;
  if (["bootstrap","owner"].includes(readiness.write_mode)) {
    preparing.innerHTML = readiness.write_mode === 'owner'
      ? '<h2>Коллекция доступна в приложении</h2><p>Откройте обновлённое приложение Memory Loop на телефоне. Эта закрытая версия пока работает в мобильном приложении.</p>'
      : '<h2>Вход выполнен</h2><p>Готовим перенос вашей коллекции. Карточки появятся здесь после завершения переноса.</p>';
    auth.hidden = false;
    form.hidden = true;
    preparing.hidden = false;
    main.hidden = true;
    header.hidden = false;
    return true;
  }
  if (!["normal", "frozen"].includes(readiness.write_mode)) throw Error("Сервер временно недоступен.");
  preparing.hidden = true;
  form.hidden = false;
  auth.hidden = true;
  main.hidden = false;
  header.hidden = false;
  if (!loaded) {
    loaded = true;
    await import("../app.js");
  } else window.dispatchEvent(new Event("memory-loop:account-ready"));
  return true;
}
async function bootstrap() {
  const n = ++attempt;
  clear();
  status.textContent = "Проверяем сеанс…";
  try {
    const response = await fetch("/api/v1/auth/web/session", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
    if (n !== attempt) return;
    if (response.status === 401) {
      status.textContent = "Войдите существующим аккаунтом Memory Loop.";
      return;
    }
    if (!response.ok) throw Error();
    if (await accept(await response.json(), n)) status.textContent = "";
  } catch {
    if (n === attempt)
      status.textContent = "Сервер входа недоступен. Повторите вход.";
  }
}
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (closing) return;
  const n = ++attempt;
  button.disabled = true;
  status.textContent = "Входим…";
  const body = {
    email: form.email.value.trim(),
    password: form.password.value,
  };
  form.password.value = "";
  try {
    const r = await fetch("/api/v1/auth/web/session", {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (n !== attempt) return;
    const value = await r.json();
    if (!r.ok) throw Error(value.error?.message || "Вход не выполнен.");
    if (await accept(value, n)) channel?.postMessage("account-changed");
  } catch (e) {
    if (n === attempt) status.textContent = e.message;
  } finally {
    body.password = "";
    button.disabled = false;
  }
});
logout.addEventListener("click", async () => {
  if (closing) return;
  closing = true;
  attempt++;
  logout.disabled = true;
  main.hidden = true;
  window.dispatchEvent(new Event("memory-loop:account-clear"));
  try {
    await productRequest("/api/v1/auth/web/session", { method: "DELETE" });
    attempt++;
    clear();
    status.textContent = "Вы вышли.";
    channel?.postMessage("signed-out");
  } catch {
    status.textContent = "Выход не подтверждён. Повторите кнопку «Выйти».";
    auth.hidden = false;
  } finally {
    closing = false;
    logout.disabled = false;
  }
});
window.addEventListener("memory-loop:session-lost", () => {
  attempt++;
  clear();
  status.textContent = "Сеанс завершён. Войдите снова.";
});
channel?.addEventListener("message", () => {
  attempt++;
  clear();
  status.textContent =
    "Аккаунт изменён в другой вкладке. Войдите снова или обновите страницу.";
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void bootstrap();
});
void bootstrap();
