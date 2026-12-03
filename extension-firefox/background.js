if (!globalThis.MemoryLoopAccount) importScripts("account.js");
if (!globalThis.MemoryLoopCaptures) importScripts("capture-store.js");
const webext = globalThis.browser ?? globalThis.chrome;
const account = MemoryLoopAccount.create({ webext });
const captures = MemoryLoopCaptures.create({ webext, account });
const trustedPopup = (sender) =>
  sender.id === webext.runtime.id &&
  sender.url === webext.runtime.getURL("popup.html");
webext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "CAPTURE_SELECTED") {
    finishCapture(message, sender)
      .then((value) => sendResponse({ ok: true, value }))
      .catch((e) => {
        if (sender.tab?.id) void showResult(sender.tab.id, e.message, false);
        sendResponse({ ok: false, error: e.message });
      });
    return true;
  }
  if (!trustedPopup(sender)) {
    sendResponse({ ok: false, error: "Источник сообщения не разрешён." });
    return false;
  }
  const actions = {
    ACCOUNT_LOGIN: () => account.login(message.payload),
    ACCOUNT_LOGOUT: () => account.logout(),
    ACCOUNT_STATUS: () => account.status(),
    ACCOUNT_DECKS: () => account.decks(),
    CAPTURE_STATUS: () => captures.status(),
    RETRY_CAPTURE: () => captures.retry(),
    MANUAL_NOTE: () => captures.begin(message.payload, null, true),
    START_CAPTURE: () => beginSelection(message.payload),
  };
  const action = actions[message.type];
  if (!action) return false;
  action()
    .then((value) => sendResponse({ ok: true, value }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
async function beginSelection(payload) {
  const [tab] = await webext.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/i.test(tab.url || ""))
    throw Error("Откройте обычную веб-страницу с видео.");
  const record = await captures.begin(payload, tab);
  await webext.scripting.executeScript({
    target: { tabId: tab.id },
    func: installCaptureOverlay,
    args: [record.id],
  });
  return { started: true };
}
async function finishCapture(message, sender) {
  const record = await captures.selection(
    message.captureId,
    sender.tab?.id,
    sender.frameId,
  );
  const validateTab = async () => {
    const [active] = await webext.tabs.query({
      active: true,
      windowId: record.tab.windowId,
    });
    if (active?.id !== record.tab.id || active.url !== record.tab.url)
      throw Error("Вкладка изменилась. Начните захват ещё раз.");
  };
  const { rect, viewport } = message;
  if (
    !rect ||
    !viewport ||
    ![
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      viewport.width,
      viewport.height,
    ].every(Number.isFinite) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width < 1 ||
    rect.height < 1 ||
    viewport.width < 1 ||
    viewport.height < 1 ||
    rect.x + rect.width > viewport.width + 1 ||
    rect.y + rect.height > viewport.height + 1 ||
    viewport.width > 16384 ||
    viewport.height > 16384
  )
    throw Error("Некорректная область кадра.");
  await validateTab();
  const screenshot = await webext.tabs.captureVisibleTab(record.tab.windowId, {
    format: "png",
  });
  await validateTab();
  const cropped = await cropScreenshot(screenshot, rect, viewport);
  const result = await captures.complete(
    record,
    cropped,
    message.originalTitle,
  );
  await showResult(
    record.tab.id,
    `Создано карточек: ${result.card_count}.` +
      (result.job_id
        ? " Заполнение продолжается на сервере."
        : result.warning_code === "AI_CONSENT_REQUIRED"
          ? " ИИ не запускался. Разрешение включается в разделе Данные и конфиденциальность приложения или сайта."
          : ""),
    true,
  );
  return result;
}
async function cropScreenshot(dataUrl, rect, viewport) {
  const sourceBlob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(sourceBlob);
  const scaleX = bitmap.width / viewport.width;
  const scaleY = bitmap.height / viewport.height;
  const sourceX = Math.max(0, Math.round(rect.x * scaleX));
  const sourceY = Math.max(0, Math.round(rect.y * scaleY));
  const sourceWidth = Math.min(
    bitmap.width - sourceX,
    Math.max(1, Math.round(rect.width * scaleX)),
  );
  const sourceHeight = Math.min(
    bitmap.height - sourceY,
    Math.max(1, Math.round(rect.height * scaleY)),
  );
  const canvas = new OffscreenCanvas(sourceWidth, sourceHeight);
  const context = canvas.getContext("2d");
  context.drawImage(
    bitmap,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    sourceWidth,
    sourceHeight,
  );
  bitmap.close();
  return blobToDataUrl(await canvas.convertToBlob({ type: "image/png" }));
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

async function showResult(tabId, message, ok) {
  try {
    await webext.scripting.executeScript({
      target: { tabId },
      func: showCaptureResult,
      args: [message, ok],
    });
  } catch {
    // The user may have navigated away after making the capture.
  }
}

function installCaptureOverlay(captureId) {
  const originalTitle = findOriginalTitle();
  document.querySelector("#__english_srs_capture_overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "__english_srs_capture_overlay";
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
    cursor: "crosshair",
    background: "rgba(5, 9, 16, 0.32)",
    userSelect: "none",
  });

  const instruction = document.createElement("div");
  instruction.textContent = "Выделите кадр с субтитрами · Esc — отмена";
  Object.assign(instruction.style, {
    position: "fixed",
    top: "18px",
    left: "50%",
    transform: "translateX(-50%)",
    padding: "10px 16px",
    borderRadius: "8px",
    background: "#20242b",
    color: "#fff",
    font: "600 14px -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
    boxShadow: "0 8px 28px rgba(0,0,0,.28)",
    pointerEvents: "none",
  });
  overlay.appendChild(instruction);

  const selection = document.createElement("div");
  Object.assign(selection.style, {
    position: "fixed",
    display: "none",
    border: "2px solid #67a5f1",
    background: "rgba(47,111,195,.08)",
    boxShadow: "0 0 0 9999px rgba(5,9,16,.56)",
    pointerEvents: "none",
  });
  overlay.appendChild(selection);
  document.documentElement.appendChild(overlay);

  let startX = 0;
  let startY = 0;
  let dragging = false;

  const removeOverlay = () => {
    document.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") removeOverlay();
  };
  document.addEventListener("keydown", onKeyDown, true);

  overlay.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    selection.style.display = "block";
    selection.style.left = `${startX}px`;
    selection.style.top = `${startY}px`;
    selection.style.width = "0";
    selection.style.height = "0";
  });

  overlay.addEventListener("mousemove", (event) => {
    if (!dragging) return;
    const x = Math.min(startX, event.clientX);
    const y = Math.min(startY, event.clientY);
    selection.style.left = `${x}px`;
    selection.style.top = `${y}px`;
    selection.style.width = `${Math.abs(event.clientX - startX)}px`;
    selection.style.height = `${Math.abs(event.clientY - startY)}px`;
  });

  overlay.addEventListener("mouseup", (event) => {
    if (!dragging) return;
    dragging = false;
    const rect = {
      x: Math.min(startX, event.clientX),
      y: Math.min(startY, event.clientY),
      width: Math.abs(event.clientX - startX),
      height: Math.abs(event.clientY - startY),
    };
    if (rect.width < 30 || rect.height < 30) {
      selection.style.display = "none";
      return;
    }
    removeOverlay();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        (globalThis.browser ?? globalThis.chrome).runtime.sendMessage({
          type: "CAPTURE_SELECTED",
          captureId,
          originalTitle,
          rect,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        });
      }),
    );
  });

  function findOriginalTitle() {
    const selectors = [
      '[itemprop="alternativeHeadline"]',
      ".b-post__origtitle",
      ".b-post__originaltitle",
      '[class*="origtitle"]',
      '[class*="original-title"]',
      "[data-original-title]",
    ];
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const value =
        element?.getAttribute?.("content") ||
        element?.getAttribute?.("data-original-title") ||
        element?.textContent;
      const normalized = String(value || "")
        .replace(/\s+/g, " ")
        .trim();
      if (normalized && normalized.length <= 300) return normalized;
    }
    return "";
  }
}

function showCaptureResult(message, ok) {
  document.querySelector("#__english_srs_capture_result")?.remove();
  const toast = document.createElement("div");
  toast.id = "__english_srs_capture_result";
  toast.textContent = message;
  Object.assign(toast.style, {
    position: "fixed",
    right: "20px",
    bottom: "20px",
    zIndex: "2147483647",
    maxWidth: "420px",
    padding: "13px 17px",
    borderRadius: "8px",
    background: ok ? "#257a50" : "#ad3341",
    color: "#fff",
    font: "600 13px/1.45 -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
    boxShadow: "0 9px 30px rgba(0,0,0,.3)",
  });
  document.documentElement.appendChild(toast);
  setTimeout(() => toast.remove(), 6500);
}
