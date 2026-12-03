import { ProductAuthError } from "./config.mjs";
import { bearerToken } from "../user-context.mjs";
import {
  sendProductJson as sendJson,
  sendProductError as sendError,
  ProductApiError,
} from "../errors.mjs";
import { queryOnly, rejectBody } from "../http.mjs";

export async function handleProductAuthApi(request, response, url, service) {
  if (request.method === "GET" && url.pathname === "/api/v1/health") {
    try {
      queryOnly(url.searchParams, []);
      rejectBody(request);
      sendJson(response, 200, { status: "ok", api_version: "v1" });
    } catch (error) {
      sendError(response, error);
    }
    return true;
  }
  const establish =
    request.method === "POST" && url.pathname === "/api/v1/auth/session";
  const logout =
    request.method === "POST" && url.pathname === "/api/v1/auth/logout";
  if (!establish && !logout) return false;
  try {
    if (!service) throw new ProductAuthError("AUTH_NOT_CONFIGURED");
    if (
      url.search ||
      ((establish || logout) &&
        (Number(request.headers["content-length"] || 0) > 0 ||
          request.headers["transfer-encoding"]))
    ) {
      request.resume?.();
      sendError(response, new ProductApiError("INVALID_REQUEST"));
      return true;
    }
    const token = bearerToken(request);
    if (logout) {
      await service.revokeSession(token);
      sendJson(response, 200, { status: "signed_out" });
    } else {
      const result = await service.establishSession(token);
      sendJson(response, 200, result);
    }
  } catch (error) {
    sendError(response, error);
  }
  return true;
}

export function isNativeProductRequest(request, url) {
  if (request.headers.origin) return false;
  // Native fetch omits Origin. Product routes enforce bearer auth themselves;
  // absence of a browser Origin is not treated as proof of identity.
  return url.pathname.startsWith("/api/v1/");
}
