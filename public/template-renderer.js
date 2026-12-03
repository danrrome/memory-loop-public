export function cardDocument(template, css, fields, origin = globalThis.location?.origin || "http://127.0.0.1:8765") {
  const rendered = renderTemplate(template, fields);
  const duplicateNotice = fields.DuplicateNotice
    ? `<aside class="memory-loop-duplicate" aria-label="Повтор слова">${escapeText(fields.DuplicateNotice)}</aside>`
    : "";
  return `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <base href="${origin}/">
        <style>
          html, body { min-height: 100%; }
          body { box-sizing: border-box; }
          audio { max-width: 100%; }
          ${css}
          .memory-loop-duplicate { width: fit-content; max-width: 100%; box-sizing: border-box; margin: 16px auto 8px; padding: 4px 8px; border: 1px solid #a18ac744; border-radius: 7px; color: #9e8bb9; font: 12px/1.4 system-ui, sans-serif; overflow-wrap: anywhere; text-align: center; }
        </style>
      </head>
      <body class="card">${rendered}${duplicateNotice}</body>
    </html>`;
}

function escapeText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function renderTemplate(template, fields) {
  let html = template;
  for (let pass = 0; pass < 10; pass += 1) {
    const before = html;
    html = html.replace(/{{#([^{}]+)}}([\s\S]*?){{\/\1}}/g, (_, name, body) =>
      hasContent(fields[name]) ? body : "",
    );
    html = html.replace(/{{\^([^{}]+)}}([\s\S]*?){{\/\1}}/g, (_, name, body) =>
      hasContent(fields[name]) ? "" : body,
    );
    if (html === before) break;
  }
  html = html.replace(/{{furigana:([^{}]+)}}/g, (_, name) => renderFurigana(fields[name]));
  html = html.replace(/{{(?:type:|text:)?([^{}]+)}}/g, (_, name) => fields[name] ?? "");
  html = html.replace(/\[sound:([^\]]+)]/gi, (_, filename) => {
    const source = mediaUrl(filename);
    return `<audio controls preload="none" src="${source}"></audio>`;
  });
  html = html.replace(/(<(?:img|audio|source)\b[^>]*\bsrc=["'])([^"']+)(["'])/gi, (_, start, source, end) => {
    if (/^(?:https?:|data:|blob:|\/)/i.test(source)) return `${start}${source}${end}`;
    return `${start}${mediaUrl(source)}${end}`;
  });
  return html;
}

function renderFurigana(value) {
  return String(value ?? "")
    .split(/(<[^>]+>)/g)
    .map((part) => part.startsWith("<") ? part : part.replace(
      /([\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+)\[([^\]\r\n]+)]/g,
      "<ruby>$1<rt>$2</rt></ruby>",
    ))
    .join("");
}

function mediaUrl(filename) {
  const path = String(filename).split("/").map(encodeURIComponent).join("/");
  return `/media/${path}`;
}

function hasContent(value) {
  const content = String(value ?? "");
  if (/<(?:img|audio|video|source)\b/i.test(content)) return true;
  return content.replace(/<[^>]*>/g, "").trim().length > 0;
}
