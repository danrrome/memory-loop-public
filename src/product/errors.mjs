import { randomUUID } from "node:crypto";
import { ProductApiError, productErrors as errors } from "./errors-core.mjs";
export { ProductApiError };
export function sendProductJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(body === undefined ? "" : JSON.stringify(body));
}
export function sendProductError(response, error) {
  if (response.headersSent) return;
  const code = errors[error?.code]
    ? error.code
    : error?.code === "23505"
      ? "CONFLICT"
      : error?.code === "23503"
        ? "NOT_FOUND"
        : "INTERNAL_ERROR";
  const [status, message] = errors[code] || [
    500,
    "Не удалось выполнить запрос.",
  ];
  const publicCode =
    {
      INVALID_AUTH_TOKEN: "UNAUTHENTICATED",
      INVALID_AUTH_IDENTITY: "UNAUTHENTICATED",
      SESSION_UNAVAILABLE: "UNAUTHENTICATED",
      ACCOUNT_UNAVAILABLE: "FORBIDDEN",
      EMAIL_NOT_CONFIRMED: "FORBIDDEN",
      AUTH_NOT_CONFIGURED: "SERVICE_UNAVAILABLE",
      AUTH_PROVIDER_UNAVAILABLE: "SERVICE_UNAVAILABLE",
      UNSAFE_RUNTIME_ROLE: "SERVICE_UNAVAILABLE",
      MEDIA_NOT_CONFIGURED: "SERVICE_UNAVAILABLE",
    }[code] || code;
  sendProductJson(response, status, {
    error: { code: publicCode, message, request_id: randomUUID() },
  });
}
