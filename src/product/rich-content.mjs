import { parseDocument } from "htmlparser2";
import { ProductApiError } from "./errors-core.mjs";
const allowed = new Set([
  "p",
  "div",
  "span",
  "strong",
  "em",
  "u",
  "s",
  "mark",
  "br",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "ruby",
  "rt",
  "details",
  "summary",
  "a",
]);
const dropped = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "link",
  "meta",
  "base",
  "template",
  "noscript",
  "head",
  "title",
]);
const aliases = {
  b: "strong",
  i: "em",
  strike: "s",
  h1: "h3",
  h2: "h3",
  h5: "h4",
  h6: "h4",
};
export function safeHref(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\u0000-\u0020]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
function hasContent(nodes) {
  return nodes.some(n=>n.type==="text" ? !!n.text.trim() :
    n.type==="element" ? hasContent(n.children) : true);
}
export function richContent(value, { resolveMedia } = {}) {
  const html = String(value || "");
  if (html.length > 131072) throw new ProductApiError("INVALID_REQUEST");
  let count = 0;
  function walk(nodes, depth = 0) {
    if (depth > 20) throw new ProductApiError("INVALID_REQUEST");
    return nodes.flatMap((node) => {
      if (++count > 4096) throw new ProductApiError("INVALID_REQUEST");
      if (node.type === "text") {
        // Imported Anki sound tags are references, never prose. Real audio
        // travels separately as a verified asset. Handle decoded entities too.
        const text=node.data.replace(/\[sound:[^\]\r\n]*\]/gi, "");
        return text ? [{type:"text",text}] : [];
      }
      if (!node.name || dropped.has(node.name)) return [];
      // These legacy wrappers also contain labels ("Definition", "Example")
      // which mean nothing without the removed player.
      if (node.attribs?.class?.split(/\s+/).includes("vocabulary-source-audio")) return [];
      if (node.name === "audio") {
        const src =
          node.attribs?.src ||
          (node.children || []).find((c) => c.name === "source")?.attribs?.src;
        const asset = resolveMedia?.(src, "audio");
        return asset
          ? [
              {
                type: "audio",
                asset_id: asset.id,
                mime_type: asset.mime_type,
                ...(asset.ai_generated ? { ai_generated: true } : {}),
                label: "word",
              },
            ]
          : [];
      }
      if (node.name === "img") {
        const asset = resolveMedia?.(node.attribs?.src, "image");
        return asset
          ? [
              {
                type: "image",
                asset_id: asset.id,
                mime_type: asset.mime_type,
                ...(asset.ai_generated ? { ai_generated: true } : {}),
              },
            ]
          : [];
      }
      const tag = aliases[node.name] || node.name,
        children = walk(node.children || [], depth + 1);
      if (["li","ul","ol","p","div","h3","h4"].includes(tag) && !hasContent(children)) return [];
      const href = tag === "a" ? safeHref(node.attribs?.href) : null;
      return allowed.has(tag)
        ? [{ type: "element", tag, children, ...(href ? { href } : {}) }]
        : children;
    });
  }
  return walk(parseDocument(html, { decodeEntities: true }).children);
}
export function richText(nodes) {
  return nodes
    .map((n) =>
      n.type === "text"
        ? n.text
        : richText(n.children || []) +
          (n.tag === "br" || ["p", "div", "li"].includes(n.tag) ? "\n" : ""),
    )
    .join("");
}
export const plainRich = (value) => richText(richContent(value)).trim();
