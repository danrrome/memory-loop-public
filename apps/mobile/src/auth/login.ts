import { text } from "../locales/messages";
import type { ProductProfile } from "./session-api";

export type SignInCredentials = { email: string; password: string };
export type SignInSender = (
  credentials: SignInCredentials,
) => Promise<{ accessToken?: string; error?: unknown }>;

export class SignInFormError extends Error {
  constructor(
    public code: "INVALID_EMAIL" | "INVALID_PASSWORD" | "SIGN_IN_FAILED",
  ) {
    const message =
      code === "INVALID_EMAIL"
        ? text("enter_a_valid_email_address_ec318e")
        : code === "INVALID_PASSWORD"
          ? text("enter_your_password_0d2d87")
          : text("could_not_sign_in_check_your_email_password_and_em_037131");
    super(message);
    this.name = "SignInFormError";
  }
}

export function validateSignIn(
  email: string,
  password: string,
): SignInCredentials {
  const normalizedEmail = email.trim().toLowerCase();
  if (
    normalizedEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  ) {
    throw new SignInFormError("INVALID_EMAIL");
  }
  if (!password || password.length > 128)
    throw new SignInFormError("INVALID_PASSWORD");
  return { email: normalizedEmail, password };
}

export async function signInWithEmail(
  sendSignIn: SignInSender,
  bootstrap: (accessToken: string) => Promise<ProductProfile>,
  email: string,
  password: string,
): Promise<ProductProfile> {
  const credentials = validateSignIn(email, password);
  let result: { accessToken?: string; error?: unknown };
  try {
    result = await sendSignIn(credentials);
  } catch {
    throw new SignInFormError("SIGN_IN_FAILED");
  }
  if (result.error || !result.accessToken)
    throw new SignInFormError("SIGN_IN_FAILED");
  return bootstrap(result.accessToken);
}
