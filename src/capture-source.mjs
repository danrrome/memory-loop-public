export function captureSourcePrompt(pageTitle, pageUrl) {
  return [String(pageTitle || "").trim(), String(pageUrl || "").trim()]
    .filter(Boolean)
    .join(" — ");
}

export function chooseCaptureSourceTitle({ originalTitle = "", aiTitle = "", pageTitle = "" } = {}) {
  const pageValue = cleanTitle(originalTitle);
  if (pageValue) return pageValue;
  const aiValue = cleanTitle(aiTitle);
  if (aiValue && isOriginalLanguageCandidate(aiValue, pageTitle)) return aiValue;
  const fallback = cleanTitle(pageTitle);
  return /[А-Яа-яЁё]/u.test(fallback) && /^\s*смотреть\s+/iu.test(String(pageTitle))
    ? ""
    : fallback;
}

function isOriginalLanguageCandidate(value, pageTitle) {
  if (!value) return false;
  const translatedRussianPage = /[А-Яа-яЁё]/u.test(String(pageTitle));
  if (translatedRussianPage && /[А-Яа-яЁё]/u.test(value) && !/[A-Za-z]/.test(value)) return false;
  return true;
}

export function cleanTitle(value) {
  return decodeBasicEntities(String(value ?? ""))
    .replace(/<[^>]*>/g, " ")
    .replace(/^\s*смотреть\s+(?:фильм|сериал|мультфильм|мультсериал)?\s*/iu, "")
    .replace(/\s+(?:смотреть\s+)?онлайн(?:\s+.*)?$/iu, "")
    .replace(/\s+[—–|]\s+(?:rezka|hdrezka|lordfilm|kinogo|filmix).*$/iu, "")
    .replace(/https?:\/\/\S+/giu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

function decodeBasicEntities(value) {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'");
}
