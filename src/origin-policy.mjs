export const EXTENSION_CLIENT_MARKER = "Memory-Loop-Capture/1";

// Configure exact web origins and installed Chrome IDs for each deployment.
export function createOriginPolicy({
  publicOrigin = process.env.SRS_PUBLIC_ORIGIN || "",
  chromeExtensionIds = process.env.SRS_CHROME_EXTENSION_IDS || "",
} = {}) {
  const webOrigins = new Set(["http://127.0.0.1:8765", "http://localhost:8765"]);
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("SRS_PUBLIC_ORIGIN must be an HTTP(S) origin without credentials or a path");
    }
    webOrigins.add(url.origin);
  }
  const ids = chromeExtensionIds.split(",").map(value => value.trim()).filter(Boolean);
  if (ids.some(id => !/^[a-p]{32}$/.test(id))) throw new Error("Invalid SRS_CHROME_EXTENSION_IDS");
  const chromeOrigins = new Set(ids.map(id => `chrome-extension://${id}`));
  return function trusted(origin, { extensionMarker = "", isPreflight = false } = {}) {
    const value = String(origin || "").trim();
    if (!value) return !isPreflight;
    if (webOrigins.has(value)) return true;
    const extensionOrigin = chromeOrigins.has(value) || /^moz-extension:\/\/[0-9a-f-]+$/i.test(value);
    if (!extensionOrigin) return false;
    return isPreflight || extensionMarker === EXTENSION_CLIENT_MARKER;
  };
}

export const originIsTrusted = createOriginPolicy();

export function corsOrigin(origin) {
  return String(origin || "").trim() || null;
}
