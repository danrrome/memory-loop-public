const webext = globalThis.browser ?? globalThis.chrome;
const server = document.querySelector("#serverUrl"),
  email = document.querySelector("#username"),
  password = document.querySelector("#password"),
  login = document.querySelector("#connectButton"),
  logout = document.querySelector("#logoutButton"),
  deck = document.querySelector("#deck"),
  word = document.querySelector("#word"),
  capture = document.querySelector("#captureButton"),
  manual = document.querySelector("#manualButton"),
  status = document.querySelector("#status");
const assist = document.querySelector("#assist"),
  retryCapture = document.querySelector("#retryCaptureButton");
const connectionPanel = document.querySelector("#connectionPanel"),
  connectionSummary = document.querySelector("#connectionSummary");
let account = null,
  revision = 0,
  pending = false;
async function message(type, payload) {
  const r = await webext.runtime.sendMessage({ type, payload });
  if (!r?.ok) throw Error(r?.error || "Не удалось связаться с расширением.");
  return r.value;
}
function ready() {
  connectionPanel.open = !account;
  connectionSummary.textContent = account
    ? (account.profile.display_name || "Аккаунт подключён") +
      " · " +
      new URL(account.serverUrl).hostname
    : "Подключение к аккаунту";
  capture.disabled = manual.disabled =
    !account || pending || deck.disabled || !word.value.trim();
  logout.hidden = !account;
  email.disabled = password.disabled = !!account;
  login.hidden = !!account;
}
function clear() {
  account = null;
  pending = false;
  retryCapture.hidden = true;
  email.value = "";
  deck.replaceChildren(new Option("Войдите в аккаунт", ""));
  deck.disabled = true;
  word.value = "";
  password.value = "";
  ready();
}
async function fill(session, expected = revision) {
  account = session;
  const items = await message("ACCOUNT_DECKS");
  if (expected !== revision) return;
  deck.replaceChildren(...items.map((d) => new Option(d.path, d.id)));
  deck.disabled = !items.length;
  status.textContent = items.length
    ? "Введите слово и выберите кадр либо сохраните без фото."
    : "Создайте колоду в веб-приложении или на телефоне.";
  const captureState = await message("CAPTURE_STATUS");
  if (expected !== revision) return;
  pending = captureState.pending;
  retryCapture.hidden = !pending;
  if (pending)
    status.textContent =
      "Предыдущая отправка не подтверждена: " +
      captureState.word +
      ". Нажмите «Повторить отправку».";
  ready();
}
retryCapture.addEventListener("click", async () => {
  retryCapture.disabled = true;
  try {
    const result = await message("RETRY_CAPTURE");
    retryCapture.hidden = true;
    pending = false;
    word.value = "";
    ready();
    status.textContent =
      result.warning_code === "AI_CONSENT_REQUIRED"
        ? "Карточки сохранены. Для ИИ разрешите передачу материалов в разделе Данные и конфиденциальность приложения или сайта."
        : "Карточки сохранены.";
  } catch (e) {
    status.textContent = e.message;
  } finally {
    retryCapture.disabled = false;
  }
});
login.addEventListener("click", async () => {
  const n = ++revision;
  login.disabled = true;
  status.classList.remove("error");
  try {
    const u = new URL(server.value.trim());
    if (
      u.username ||
      u.password ||
      u.pathname !== "/" ||
      u.search ||
      u.hash ||
      (u.protocol !== "https:" &&
        !(
          u.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(u.hostname)
        ))
    )
      throw Error("Укажите HTTPS-адрес сервера без пути.");
    const permission = { origins: [u.protocol + "//" + u.hostname + "/*"] };
    const allowed =
      u.protocol === "https:"
        ? await webext.permissions.request(permission)
        : await webext.permissions.contains(permission);
    if (!allowed) throw Error("Разрешите доступ к выбранному серверу.");
    const payload = {
      serverUrl: u.origin,
      email: email.value.trim(),
      password: password.value,
    };
    password.value = "";
    status.textContent = "Входим…";
    const session = await message("ACCOUNT_LOGIN", payload);
    payload.password = "";
    if (n === revision) await fill(session, n);
  } catch (e) {
    if (n === revision) {
      clear();
      status.textContent = e.message;
      status.classList.add("error");
    }
  } finally {
    login.disabled = false;
  }
});
logout.addEventListener("click", async () => {
  revision++;
  clear();
  logout.hidden = false;
  logout.disabled = true;
  try {
    await message("ACCOUNT_LOGOUT");
    status.textContent = "Вы вышли. Личные данные расширения очищены.";
    logout.hidden = true;
  } catch (e) {
    status.textContent = e.message;
    status.classList.add("error");
    logout.hidden = false;
  } finally {
    logout.disabled = false;
  }
});
server.addEventListener("input", () => {
  if (account) {
    server.value = account.serverUrl;
    status.textContent = "Сначала выйдите из текущего аккаунта.";
  }
});
word.addEventListener("input", ready);
deck.addEventListener("change", ready);
password.addEventListener("keydown", (e) => {
  if (e.key === "Enter") login.click();
});
capture.addEventListener("click", async () => {
  capture.disabled = true;
  try {
    await message("START_CAPTURE", {
      deckId: deck.value,
      word: word.value.trim(),
      assist: assist.value || "dictionary",
    });
    window.close();
  } catch (e) {
    status.textContent = e.message;
    ready();
  }
});
manual.addEventListener("click", async () => {
  manual.disabled = true;
  try {
    const result = await message("MANUAL_NOTE", {
      deckId: deck.value,
      word: word.value.trim(),
      assist: assist.value || "dictionary",
    });
    word.value = "";
    status.textContent =
      result.warning_code === "AI_CONSENT_REQUIRED"
        ? "Созданы карточки. ИИ не запускался: разрешение включается в настройках аккаунта."
        : `Создано карточек: ${result.card_count}.`;
  } catch (e) {
    status.textContent = e.message;
    const state = await message("CAPTURE_STATUS").catch(() => ({
      pending: false,
    }));
    pending = state.pending;
    retryCapture.hidden = !pending;
  } finally {
    ready();
  }
});
webext.storage.onChanged?.addListener((changes, area) => {
  if (
    area === "session" &&
    changes.productAccount &&
    account &&
    changes.productAccount.newValue?.nonce !== account.nonce
  ) {
    revision++;
    clear();
    status.textContent = "Аккаунт изменился. Откройте расширение заново.";
  }
});
(async () => {
  const n = revision;
  clear();
  try {
    const saved = await webext.storage.local.get("serverUrl");
    server.value = saved.serverUrl || globalThis.MemoryLoopDefaultServer || "http://127.0.0.1:8766";
    const session = await message("ACCOUNT_STATUS");
    if (n !== revision) return;
    if (session.signedIn) await fill(session, n);
    else status.textContent = "Введите почту и пароль аккаунта Memory Loop.";
  } catch (e) {
    status.textContent = e.message;
    status.classList.add("error");
  }
})();
