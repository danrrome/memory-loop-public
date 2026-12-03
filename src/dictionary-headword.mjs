// Shared normalization has no dictionary, filesystem or provider dependency.
export function normalizeDictionaryHeadword(value) {
  return decodeBasicEntities(String(value ?? ""))
    .replace(/<[^>]*>/g, " ")
    .normalize("NFKC")
    .replaceAll("_", " ")
    .replaceAll("’", "'")
    .replace(/^\s*to\s+/i, "")
    .toLocaleLowerCase("en-US")
    .replace(/\s+/g, " ")
    .trim();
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
