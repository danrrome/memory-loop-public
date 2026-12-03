import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  sendProductJson,
  sendProductError,
  ProductApiError,
} from "./errors.mjs";
import { rejectBody, queryOnly } from "./http.mjs";
// Only reviewed repository assets belong here. Uploads and private media never enter this registry.
const resources = new Map([
  [
    "brand",
    {
      file: new URL("../../public/logo/memory-loop-192.png", import.meta.url),
      mime: "image/png",
      source: "Memory Loop interface",
      rights: "project_brand",
    },
  ],
]);
export async function handlePublicResource(request, response, url) {
  if (!/^\/api\/v1\/public-assets(?:\/|$)/.test(url.pathname)) return false;
  try {
    if (request.method !== "GET") throw new ProductApiError("NOT_FOUND");
    queryOnly(url.searchParams, []);
    rejectBody(request);
    if (url.pathname === "/api/v1/public-assets") {
      sendProductJson(response, 200, {
        items: [...resources].map(([id, r]) => ({
          id,
          mime_type: r.mime,
          source: r.source,
          rights: r.rights,
          url: "/api/v1/public-assets/" + id,
        })),
      });
      return true;
    }
    const id = url.pathname.slice("/api/v1/public-assets/".length),
      resource = resources.get(id);
    if (!resource) throw new ProductApiError("NOT_FOUND");
    const data = await readFile(resource.file);
    response.writeHead(200, {
      "Content-Type": resource.mime,
      "Content-Length": String(data.length),
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ETag: '"' + createHash("sha256").update(data).digest("hex") + '"',
    });
    response.end(data);
  } catch (error) {
    sendProductError(response, error);
  }
  return true;
}
