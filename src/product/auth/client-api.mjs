import {
  readProductJson,
  objectOnly,
  queryOnly,
  rejectBody,
} from "../http.mjs";
import { ProductAuthError } from "./config.mjs";
import {
  ProductApiError,
  sendProductJson,
  sendProductError,
} from "../errors.mjs";
import { bearerToken } from "../user-context.mjs";
export async function handleClientAuth(request, response, url, service) {
  const match = /^\/api\/v1\/auth\/(web|extension)\/session$/.exec(
    url.pathname,
  );
  if (!match) return false;
  try {
    if (!service) throw new ProductAuthError("AUTH_NOT_CONFIGURED");
    queryOnly(url.searchParams, []);
    const kind = match[1];
    if (kind === "web" && request.headers.authorization)
      throw new ProductAuthError("INVALID_AUTH_TOKEN");
    if (kind === "extension" && service.cookieToken(request))
      throw new ProductAuthError("INVALID_AUTH_TOKEN");
    if (request.method === "POST") {
      if (kind === "web") service.sameOrigin(request);
      const body = await readProductJson(request);
      objectOnly(body, ["email", "password"], ["email", "password"]);
      const session = await service.login({
        ...body,
        kind,
        address: request.socket?.remoteAddress || "unknown",
      });
      if (kind === "web") {
        response.setHeader("Set-Cookie", service.cookie(session.token));
        sendProductJson(response, 200, {
          profile: session.profile,
          csrf: session.csrf,
          expires_at: session.expires_at,
        });
      } else
        sendProductJson(response, 200, {
          token: session.token,
          profile: session.profile,
          expires_at: session.expires_at,
        });
    } else if (request.method === "GET") {
      rejectBody(request);
      const token =
          kind === "web" ? service.cookieToken(request) : bearerToken(request),
        session = await service.resolve(token, kind, request);
      sendProductJson(response, 200, {
        profile: session.profile,
        ...(kind === "web" ? { csrf: session.csrf } : {}),
        expires_at: session.expires_at,
      });
    } else if (request.method === "DELETE") {
      rejectBody(request);
      const token =
        kind === "web" ? service.cookieToken(request) : bearerToken(request);
      await service.logout(token, kind, request);
      if (kind === "web")
        response.setHeader("Set-Cookie", service.cookie("", true));
      sendProductJson(response, 200, { status: "signed_out" });
    } else throw new ProductApiError("NOT_FOUND");
  } catch (e) {
    request.resume?.();
    sendProductError(response, e);
  }
  return true;
}
export function assertClientRoute(context, method, path) {
  if (context.clientKind !== "extension") return;
  if (method === "GET" && ["/api/v1/me", "/api/v1/decks"].includes(path))
    return;
  if (method === "GET" && /^\/api\/v1\/captures\/[0-9a-f-]{36}$/.test(path)) return;
  if (method === "POST" && ["/api/v1/media", "/api/v1/captures"].includes(path))
    return;
  throw new ProductApiError("FORBIDDEN");
}
