"use strict";
const $ = (id) => document.getElementById(id);
let session = null,
  email = "",
  proof = null,
  requestId = null,
  exportKey = null,
  busy = false,
  consent = null;
function message(text) {
  $("message").textContent = text;
}
async function request(path, method = "GET", body, key) {
  const response = await fetch("/api/v1" + path, {
    method,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(session
        ? {
            "X-CSRF-Token": session.csrf,
            "X-Memory-Loop-Account": session.profile.id,
          }
        : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (response.status === 401) clear();
  if (!response.ok) throw Error(result.error?.message || "Запрос не выполнен.");
  return result;
}
async function action(fn) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  message("Выполняется…");
  try {
    await fn();
  } catch {
    message(
      "Не удалось выполнить запрос. Проверьте данные и соединение. Если отправлялось удаление, оно могло быть принято до обрыва связи.",
    );
  } finally {
    busy = false;
    document.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }
}
function clear() {
  session = null;
  proof = null;
  requestId = null;
  exportKey = null;
  email = "";
  $("email").value = "";
  consent = null;
  $("account").hidden = true;
  $("login").hidden = false;
  $("remove").hidden = true;
  $("password").value = "";
  $("verify-password").value = "";
  $("confirmation").value = "";
  $("exports").replaceChildren();
  $("jobs").textContent = "";
  $("name").textContent = "";
}
async function refresh() {
  const [exports, jobs, privacy] = await Promise.all([
    request("/account/exports"),
    request("/jobs"),
    request("/account/privacy"),
  ]);
  consent = privacy;
  $("ai").textContent = consent.external_ai
    ? "Отозвать разрешение ИИ"
    : "Разрешить передачу материалов OpenAI";
  $("exports").replaceChildren();
  for (const e of exports.items) {
    const link = document.createElement("a");
    link.href =
      "/api/v1/account/exports/" + encodeURIComponent(e.id) + "/content";
    link.download = "memory-loop-export.zip";
    link.textContent =
      "Скачать ZIP — до " + new Date(e.expires_at).toLocaleString();
    $("exports").append(link);
  }
  $("jobs").textContent = jobs.items
    .filter((j) => j.kind === "export")
    .map(
      (j) =>
        ({
          queued: "Экспорт ожидает обработки",
          running: "Экспорт создаётся",
          succeeded: "Экспорт готов",
          failed: "Экспорт не создан",
          cancelled: "Экспорт отменён",
        })[j.status],
    )
    .join(". ");
  message("Статус обновлён.");
}
$("login").addEventListener("submit", (event) => {
  event.preventDefault();
  void action(async () => {
    email = $("email").value.trim();
    const password = $("password").value;
    try {
      session = await request("/auth/web/session", "POST", { email, password });
    } finally {
      $("password").value = "";
    }
    proof = null;
    requestId = null;
    $("name").textContent = session.profile.display_name;
    $("login").hidden = true;
    $("account").hidden = false;
    await refresh();
  });
});
$("export").onclick = () =>
  void action(async () => {
    exportKey ||= crypto.randomUUID();
    await request("/account/exports", "POST", {}, exportKey);
    exportKey = null;
    await refresh();
  });
$("refresh").onclick = () => void action(refresh);
$("verify").addEventListener("submit", (event) => {
  event.preventDefault();
  void action(async () => {
    try {
      proof = await request("/account/deletion/verify", "POST", {
        email,
        password: $("verify-password").value,
      });
    } finally {
      $("verify-password").value = "";
    }
    requestId = crypto.randomUUID();
    $("remove").hidden = false;
    message(
      "Личность подтверждена на 5 минут. Введите DELETE, чтобы запросить удаление.",
    );
  });
});
$("remove").addEventListener("submit", (event) => {
  event.preventDefault();
  if ($("confirmation").value !== "DELETE" || !proof) return;
  void action(async () => {
    await request(
      "/account/deletion",
      "POST",
      { challenge: proof.challenge, confirmation: "DELETE" },
      requestId,
    );
    clear();
    message("Запрос удаления принят. Доступ закрыт, данные удаляются.");
  });
});
$("logout").onclick = () =>
  void action(async () => {
    try {
      await request("/auth/web/session", "DELETE");
    } finally {
      clear();
    }
    message("Вы вышли.");
  });
window.addEventListener("pagehide", clear);

$("ai").onclick = () =>
  void action(async () => {
    if (!consent) return;
    await request(
      "/account/privacy",
      "PATCH",
      {
        external_ai: !consent.external_ai,
        policy_version: consent.policy_version,
      },
      crypto.randomUUID(),
    );
    await refresh();
  });
