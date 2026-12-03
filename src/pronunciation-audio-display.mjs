// Pure audio labels shared by Service and offline Personal.
export function parseAudioMetadata(value) {
  if (value && typeof value === "object") return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function renderPronunciationAudioInfo(audioMetadata, audio = "") {
  const metadata = parseAudioMetadata(audioMetadata);
  if (metadata.status === "found") {
    if (metadata.synthetic) {
      const language = metadata.accent || "язык не указан";
      return `<span class="audio-info-label">AI-озвучка · ${escapeHtml(language)}</span><small>Синтетический голос: ${escapeHtml(metadata.provider || "AI")} · ${escapeHtml(metadata.model || "модель не указана")}</small>`;
    }
    const nonUk = metadata.isUk ? "" : " · не UK";
    const label = `Живая запись · ${metadata.accent || "страна/акцент не указаны"}${nonUk}`;
    const details = [];
    if (metadata.author) details.push(`автор: ${escapeHtml(metadata.author)}`);
    if (metadata.license) {
      const licenseUrl = safeHttpsUrl(metadata.licenseUrl);
      details.push(licenseUrl
        ? `<a href="${escapeHtml(licenseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(metadata.license)}</a>`
        : escapeHtml(metadata.license));
    }
    const source = safeHttpsUrl(metadata.sourceUrl)
      ? `<a href="${escapeHtml(metadata.sourceUrl)}" target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>`
      : "Wikimedia Commons";
    const attribution = details.length ? ` · ${details.join(" · ")}` : "";
    return `<span class="audio-info-label">${escapeHtml(label)}</span><small>Источник: ${source}${attribution}</small>`;
  }
  if (metadata.status === "missing") {
    return '<span class="audio-info-label audio-info-unavailable">Озвучка не найдена в открытых источниках.</span>';
  }
  if (metadata.status === "error") {
    return '<span class="audio-info-label audio-info-unavailable">Озвучка временно не получена: источник был недоступен.</span>';
  }
  if (String(audio || "").trim()) {
    return '<span class="audio-info-label audio-info-unavailable">Импортированная запись: страна и акцент не подтверждены.</span>';
  }
  return '<span class="audio-info-label audio-info-unavailable">Озвучка ещё не проверена.</span>';
}

export function safeHttpsUrl(value) {
  try {
    const input = String(value || "").trim();
    const url = new URL(input.startsWith("//") ? `https:${input}` : input);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
