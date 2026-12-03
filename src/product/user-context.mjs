import { ProductAuthError } from "./auth/config.mjs";

const contexts = new WeakSet();
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Called only after provider verification and resolution of an active internal session. */
export function createVerifiedUserContext({
  userId,
  issuer,
  subject,
  sessionId,
  clientKind = "native",
  clientSessionId = null,
}) {
  if (
    ![userId, subject, sessionId].every((value) => uuid.test(String(value))) ||
    typeof issuer !== "string" ||
    !issuer
  ) {
    throw new ProductAuthError("INVALID_AUTH_IDENTITY");
  }
  if (
    !["native", "web", "extension"].includes(clientKind) ||
    (clientSessionId !== null && !uuid.test(clientSessionId))
  )
    throw new ProductAuthError("INVALID_AUTH_IDENTITY");
  const context = Object.freeze({
    userId,
    issuer,
    subject,
    sessionId,
    ...(clientKind === "native" ? {} : { clientKind, clientSessionId }),
  });
  contexts.add(context);
  return context;
}

export function assertVerifiedUserContext(context) {
  if (!context || !contexts.has(context))
    throw new ProductAuthError("INVALID_AUTH_IDENTITY");
  return context;
}

export function bearerToken(request) {
  const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(
    String(request.headers.authorization || ""),
  );
  if (!match || match[1].length > 16_384)
    throw new ProductAuthError("INVALID_AUTH_TOKEN");
  return match[1];
}

export async function resolveRequestUser(request, authService) {
  if (!authService) throw new ProductAuthError("AUTH_NOT_CONFIGURED");
  return assertVerifiedUserContext(
    await authService.resolveUser(bearerToken(request)),
  );
}
