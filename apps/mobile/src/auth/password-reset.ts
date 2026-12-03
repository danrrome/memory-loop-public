import { text } from "../locales/messages";
export type ResetSender = (
  email: string,
  redirectTo: string,
) => Promise<{ error?: unknown | null }>;
export type PasswordUpdater = (
  password: string,
) => Promise<{ error?: unknown | null }>;

export class PasswordResetError extends Error {
  constructor(
    public code:
      | "INVALID_EMAIL"
      | "INVALID_PASSWORD"
      | "PASSWORD_MISMATCH"
      | "REQUEST_FAILED"
      | "UPDATE_FAILED"
      | "INVALID_RECOVERY_LINK",
  ) {
    const message =
      code === "INVALID_EMAIL"
        ? text("enter_a_valid_email_address_ec318e")
        : code === "INVALID_PASSWORD"
          ? text("your_password_must_contain_8_to_128_characters_ec0f45")
          : code === "PASSWORD_MISMATCH"
            ? text("passwords_do_not_match_be71c6")
            : code === "REQUEST_FAILED"
              ? text("could_not_send_the_request_try_again_later_11e6c2")
              : code === "INVALID_RECOVERY_LINK"
                ? text("this_recovery_link_is_invalid_or_expired_a9b138")
                : text(
                    "could_not_change_your_password_request_another_ema_afc081",
                  );
    super(message);
    this.name = "PasswordResetError";
  }
}

function normalizedEmail(input: string) {
  const email = input.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new PasswordResetError("INVALID_EMAIL");
  }
  return email;
}

/** Always returns the same user-facing result for known and unknown addresses. */
export async function requestPasswordReset(
  send: ResetSender,
  input: string,
  redirectTo: string,
) {
  const email = normalizedEmail(input);
  if (
    typeof redirectTo !== "string" ||
    !/^([a-z][a-z0-9+.-]*:\/\/|https:\/\/)/i.test(redirectTo) ||
    redirectTo.length > 2048
  ) {
    throw new PasswordResetError("REQUEST_FAILED");
  }
  try {
    const result = await send(email, redirectTo);
    if (result.error) throw new Error("Provider rejected request.");
  } catch {
    throw new PasswordResetError("REQUEST_FAILED");
  }
  return text("if_this_address_is_registered_we_have_sent_an_emai_e68f4f");
}

export async function updatePassword(
  update: PasswordUpdater,
  password: string,
  confirmation: string,
) {
  if (password.length < 8 || password.length > 128)
    throw new PasswordResetError("INVALID_PASSWORD");
  if (password !== confirmation)
    throw new PasswordResetError("PASSWORD_MISMATCH");
  try {
    const result = await update(password);
    if (result.error) throw new Error("Provider rejected update.");
  } catch {
    throw new PasswordResetError("UPDATE_FAILED");
  }
}

export async function exchangeRecoveryCode(
  code: string,
  exchange: (
    code: string,
  ) => Promise<{ accessToken?: string | null; error?: unknown }>,
) {
  if (!code || code.length > 2048)
    throw new PasswordResetError("INVALID_RECOVERY_LINK");
  try {
    const result = await exchange(code);
    if (
      result.error ||
      typeof result.accessToken !== "string" ||
      result.accessToken.length < 20
    ) {
      throw new Error("Invalid recovery exchange.");
    }
    return true;
  } catch {
    throw new PasswordResetError("INVALID_RECOVERY_LINK");
  }
}
