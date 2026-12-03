import { plainRich, richContent } from "./rich-content.mjs";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function mediaPath(value) {
  if (typeof value !== "string" || value.length > 1024) return null;
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  value = value.replace(/^\/media\//, "");
  return !value ||
    /[\\\u0000-\u001f?#:]/.test(value) ||
    value.startsWith("/") ||
    value.split("/").some((s) => !s || s === "." || s === "..")
    ? null
    : value;
}
export function mediaResolver(assets) {
  return (source, kind) => {
    const path = mediaPath(source);
    return path
      ? assets.find(
          (a) =>
            a.kind === kind &&
            uuid.test(a.id) &&
            (a.path === path || a.id === path),
        ) || null
      : null;
  };
}
export async function presentationAssets(client, context, noteId) {
  const { rows } = await client.query(
    `SELECT a.id::text,a.mime_type,a.provenance,a.legacy_path,a.storage_key,m.role FROM product.note_media m JOIN product.media_assets a ON a.id=m.asset_id AND a.user_id=m.user_id WHERE m.user_id=$1 AND m.note_id=$2 ORDER BY a.id`,
    [context.userId, noteId],
  );
  return rows
    .filter(
      (a) =>
        a.storage_key.startsWith(`private/${context.userId}/`) &&
        ((a.role === "image" &&
          /^image\/(png|jpeg|webp|gif)$/.test(a.mime_type)) ||
          (a.role === "audio" &&
            /^audio\/(mpeg|ogg|wav|flac)$/.test(a.mime_type))),
    )
    .map((a) => ({
      id: a.id,
      kind: a.role,
      mime_type: a.mime_type,
      ...(a.provenance?.source === "generated" ? { ai_generated: true } : {}),
      path:
        a.legacy_path ||
        a.storage_key.slice(`private/${context.userId}/`.length),
    }));
}
export function imageNodes(field, assets) {
  const resolveMedia = mediaResolver(assets);
  let nodes = richContent(field, { resolveMedia });
  if (
    !String(field || "").trim() &&
    assets.filter((a) => a.kind === "image").length === 1
  ) {
    const a = assets.find((a) => a.kind === "image");
    nodes = [
      {
        type: "image",
        asset_id: a.id,
        mime_type: a.mime_type,
        ...(a.ai_generated ? { ai_generated: true } : {}),
      },
    ];
  }
  if (plainRich(field) && !String(field).includes("<")) {
    const a = resolveMedia(field, "image");
    if (a)
      nodes = [
        {
          type: "image",
          asset_id: a.id,
          mime_type: a.mime_type,
          ...(a.ai_generated ? { ai_generated: true } : {}),
        },
      ];
  }
  function images(n) {
    return n.type === "image"
      ? [n]
      : n.type === "element"
        ? n.children.flatMap(images)
        : [];
  }
  return nodes.flatMap(images);
}

export function audioNodes(field, assets, label = "word") {
  const resolveMedia = mediaResolver(assets);
  const escaped = (value) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const html = String(field || "").replace(
    /\[sound:([^\]]+)\]/gi,
    (_, name) => `<audio src="${escaped(name)}"></audio>`,
  );
  let nodes = richContent(html, { resolveMedia });
  if (!html.trim() && assets.filter((a) => a.kind === "audio").length === 1) {
    const a = assets.find((a) => a.kind === "audio");
    nodes = [
      {
        type: "audio",
        asset_id: a.id,
        mime_type: a.mime_type,
        ...(a.ai_generated ? { ai_generated: true } : {}),
      },
    ];
  }
  function audios(n) {
    return n.type === "audio"
      ? [{ ...n, label }]
      : n.type === "element"
        ? n.children.flatMap(audios)
        : [];
  }
  return nodes.flatMap(audios);
}
