import { text } from "../locales/messages";
export type SignUpInput = {
  email: string;
  password: string;
  options: { emailRedirectTo: string };
};

export type SignUpSender = (
  input: SignUpInput,
) => Promise<{ error: unknown | null }>;

export class RegistrationFormError extends Error {
  constructor(
    public code: "INVALID_EMAIL" | "INVALID_PASSWORD" | "SIGNUP_FAILED",
  ) {
    const message =
      code === "INVALID_EMAIL"
        ? text("enter_a_valid_email_address_ec318e")
        : code === "INVALID_PASSWORD"
          ? text("your_password_must_contain_8_to_128_characters_ec0f45")
          : text("could_not_send_the_email_check_your_connection_and_23f9d0");
    super(message);
    this.name = "RegistrationFormError";
  }
}

export function validateRegistration(email: string, password: string) {
  const normalizedEmail = email.trim().toLowerCase();
  if (
    normalizedEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  ) {
    throw new RegistrationFormError("INVALID_EMAIL");
  }
  if (password.length < 8 || password.length > 128)
    throw new RegistrationFormError("INVALID_PASSWORD");
  return { email: normalizedEmail, password };
}

export async function registerWithEmail(
  sendSignUp: SignUpSender,
  email: string,
  password: string,
  emailRedirectTo: string,
) {
  const credentials = validateRegistration(email, password);
  try {
    const result = await sendSignUp({
      ...credentials,
      options: { emailRedirectTo },
    });
    if (result.error) throw new Error("Provider rejected sign-up.");
  } catch {
    // Не показываем исходную ошибку провайдера: она может раскрыть наличие аккаунта.
    throw new RegistrationFormError("SIGNUP_FAILED");
  }
  return {
    email: credentials.email,
    message: text("if_this_address_can_be_registered_we_have_sent_a_c_32a508"),
  };
}
