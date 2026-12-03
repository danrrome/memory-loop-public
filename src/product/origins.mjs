import { ProductApiError } from "./errors.mjs";
const headers = new Set([
  "authorization",
  "content-type",
  "idempotency-key",
  "x-csrf-token",
  "x-memory-loop-extension",
  "x-memory-loop-account",
]);
const methods = new Set(["GET", "POST", "PATCH", "DELETE"]);
export function productOriginPolicy(publicApiUrl, extensionOrigins = []) {
  const web = new URL(publicApiUrl).origin;
  for (const value of extensionOrigins)
    if (
      !/^chrome-extension:\/\/[a-p]{32}$/.test(value) &&
      !/^moz-extension:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        value,
      )
    )
      throw Error("Configure exact extension origins only.");
  const extensions = new Set(extensionOrigins);
  return (request, url) => {
    const origin = request.headers.origin,
      preflight = request.method === "OPTIONS";
    if (origin && origin !== web && !extensions.has(origin))
      throw new ProductApiError("FORBIDDEN");
    if (preflight) {
      if (
        !origin ||
        !url.pathname.startsWith("/api/v1/") ||
        !methods.has(request.headers["access-control-request-method"]) ||
        String(request.headers["access-control-request-headers"] || "")
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
          .some((h) => !headers.has(h))
      )
        throw new ProductApiError("FORBIDDEN");
    } else if (
      extensions.has(origin) &&
      request.headers["x-memory-loop-extension"] !== "Memory-Loop-Capture/2"
    )
      throw new ProductApiError("FORBIDDEN");
    return { origin, credentials: origin === web };
  };
}
