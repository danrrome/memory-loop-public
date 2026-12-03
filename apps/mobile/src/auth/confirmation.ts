import { text } from "../locales/messages";
import { SessionBootstrapError, type ProductProfile } from "./session-api";

export class EmailConfirmationError extends Error {
  constructor(public code: "INVALID_LINK" | "CONFIRMATION_FAILED") {
    super(
      code === "INVALID_LINK"
        ? text("this_confirmation_link_is_invalid_or_expired_0f61f2")
        : text("could_not_confirm_your_email_request_another_email_17cbb6"),
    );
    this.name = "EmailConfirmationError";
  }
}

export function confirmationCodeFromParams(params: {
  code?: string | string[];
  error?: string | string[];
  access_token?: string | string[];
  refresh_token?: string | string[];
}): string {
  const code =
    Array.isArray(params.code) && params.code.length === 1
      ? params.code[0]
      : params.code;
  if (
    params.error !== undefined ||
    params.access_token !== undefined ||
    params.refresh_token !== undefined ||
    typeof code !== "string" ||
    !code ||
    /\s|[\u0000-\u001f\u007f]/.test(code) ||
    code.length > 2048
  ) {
    throw new EmailConfirmationError("INVALID_LINK");
  }
  return code;
}

/** Cache the operation, not whether an Effect has subscribed to it. React may
 * clean up and reattach an Effect while this single-use exchange is in flight. */
export class CallbackAttempts<T> {
  private attempts = new Map<string, Promise<T>>();
  run(
    code: string,
    mode: "confirmation" | "recovery",
    action: () => Promise<T>,
  ) {
    confirmationCodeFromParams({ code });
    const key = JSON.stringify([mode, code]);
    const existing = this.attempts.get(key);
    if (existing) return existing;
    if (this.attempts.size >= 8)
      return Promise.reject(new EmailConfirmationError("INVALID_LINK"));
    const operation = Promise.resolve().then(action);
    this.attempts.set(key, operation);
    return operation;
  }
}

export async function confirmEmailAndBootstrap(
  code: string,
  exchange: (
    code: string,
  ) => Promise<{ accessToken?: string; error?: unknown }>,
  bootstrap: (accessToken: string) => Promise<ProductProfile>,
): Promise<ProductProfile> {
  if (!code || code.length > 2048)
    throw new EmailConfirmationError("INVALID_LINK");
  let exchanged: { accessToken?: string; error?: unknown };
  try {
    exchanged = await exchange(code);
  } catch {
    throw new EmailConfirmationError("CONFIRMATION_FAILED");
  }
  if (exchanged.error || !exchanged.accessToken)
    throw new EmailConfirmationError("CONFIRMATION_FAILED");
  try {
    return await bootstrap(exchanged.accessToken);
  } catch (error) {
    if (error instanceof SessionBootstrapError) throw error;
    throw new SessionBootstrapError("SERVER_UNAVAILABLE");
  }
}
