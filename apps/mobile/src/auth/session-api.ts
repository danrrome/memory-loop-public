import { text } from "../locales/messages";
import { authRequestSignal } from "./deadline";
import type { RuntimeConfig } from "../config/runtime";
import { validReviewRetention } from '../product/preferences';

export type ProductProfile = {
  id: string;
  version: number;
  onboarding_completed: boolean;
  display_name: string;
  interface_language: "ru" | "en";
  translation_language: "ru" | "en";
  study_languages: Array<"en" | "ja">;
  study_time_zone: string;
  again_delay_minutes?: number;
  request_retention?: number;
  typing_hints?: boolean;
};

export class SessionBootstrapError extends Error {
  constructor(
    public code:
      | "UNCONFIGURED"
      | "SESSION_REJECTED"
      | "ACCOUNT_UNAVAILABLE"
      | "SERVER_UNAVAILABLE"
      | "INVALID_RESPONSE",
  ) {
    super(
      code === "UNCONFIGURED"
        ? text("the_sign_in_server_is_not_configured_944af2")
        : code === "SESSION_REJECTED"
          ? text("sign_in_again_f7a72d")
          : code === "ACCOUNT_UNAVAILABLE"
            ? text("could_not_open_your_account_def53b")
            : code === "INVALID_RESPONSE"
              ? text("the_server_returned_an_invalid_response_006a6f")
              : text(
                  "the_server_is_temporarily_unavailable_try_again_la_7753be",
                ),
    );
    this.name = "SessionBootstrapError";
  }
}

export function isProfile(value: unknown): value is ProductProfile {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ProductProfile>;
  return (
    (item.typing_hints === undefined || typeof item.typing_hints === "boolean") &&
    (item.request_retention === undefined || validReviewRetention(item.request_retention)) &&
    (item.again_delay_minutes === undefined || (Number.isInteger(item.again_delay_minutes) && Number(item.again_delay_minutes)>=1 && Number(item.again_delay_minutes)<=1440)) &&
    typeof item.onboarding_completed === "boolean" &&
    typeof item.id === "string" &&
    item.id.length > 0 &&
    Number.isInteger(item.version) &&
    Number(item.version) > 0 &&
    typeof item.display_name === "string" &&
    item.display_name.length > 0 &&
    ["ru", "en"].includes(String(item.interface_language)) &&
    ["ru", "en"].includes(String(item.translation_language)) &&
    Array.isArray(item.study_languages) &&
    item.study_languages.length > 0 &&
    item.study_languages.every(
      (language) => language === "en" || language === "ja",
    ) &&
    typeof item.study_time_zone === "string" &&
    item.study_time_zone.length > 0
  );
}

export async function establishProductSession(
  config: RuntimeConfig,
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<ProductProfile> {
  if (!config.apiBaseUrl) throw new SessionBootstrapError("UNCONFIGURED");
  if (
    typeof accessToken !== "string" ||
    accessToken.length < 20 ||
    accessToken.length > 16_384
  ) {
    throw new SessionBootstrapError("SESSION_REJECTED");
  }
  let response: Response;
  try {
    response = await fetcher(`${config.apiBaseUrl}/auth/session`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      redirect: "error",
      signal: authRequestSignal(10_000),
    });
  } catch {
    throw new SessionBootstrapError("SERVER_UNAVAILABLE");
  }
  if (response.status === 401)
    throw new SessionBootstrapError("SESSION_REJECTED");
  if (response.status === 403)
    throw new SessionBootstrapError("ACCOUNT_UNAVAILABLE");
  if (response.status === 503)
    throw new SessionBootstrapError("SERVER_UNAVAILABLE");
  if (
    !response.ok ||
    !/^application\/json\b/i.test(response.headers.get("content-type") || "") ||
    Number(response.headers.get("content-length")) > 16_384
  ) {
    throw new SessionBootstrapError(
      response.ok ? "INVALID_RESPONSE" : "SERVER_UNAVAILABLE",
    );
  }
  let body: unknown;
  try {
    const raw = await response.text();
    if (raw.length > 16_384) throw new Error();
    body = JSON.parse(raw);
  } catch {
    throw new SessionBootstrapError("INVALID_RESPONSE");
  }
  if (
    response.url &&
    new URL(response.url).origin !== new URL(config.apiBaseUrl).origin
  ) {
    throw new SessionBootstrapError("INVALID_RESPONSE");
  }
  if (!isProfile(body)) throw new SessionBootstrapError("INVALID_RESPONSE");
  return body;
}

export async function revokeProductSession(
  config: RuntimeConfig,
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!config.apiBaseUrl) throw new SessionBootstrapError("UNCONFIGURED");
  if (
    typeof accessToken !== "string" ||
    accessToken.length < 20 ||
    accessToken.length > 16_384
  ) {
    throw new SessionBootstrapError("SESSION_REJECTED");
  }
  let response: Response;
  try {
    response = await fetcher(`${config.apiBaseUrl}/auth/logout`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      redirect: "error",
      signal: authRequestSignal(10_000),
    });
  } catch {
    throw new SessionBootstrapError("SERVER_UNAVAILABLE");
  }
  if (response.status === 401)
    throw new SessionBootstrapError("SESSION_REJECTED");
  if (response.status === 503 || !response.ok)
    throw new SessionBootstrapError("SERVER_UNAVAILABLE");
  if (
    !/^application\/json\b/i.test(response.headers.get("content-type") || "") ||
    Number(response.headers.get("content-length")) > 1024
  ) {
    throw new SessionBootstrapError("INVALID_RESPONSE");
  }
  let body: unknown;
  try {
    const raw = await response.text();
    if (raw.length > 16_384) throw new Error();
    body = JSON.parse(raw);
  } catch {
    throw new SessionBootstrapError("INVALID_RESPONSE");
  }
  if (
    !body ||
    typeof body !== "object" ||
    (body as { status?: unknown }).status !== "signed_out"
  ) {
    throw new SessionBootstrapError("INVALID_RESPONSE");
  }
  if (
    response.url &&
    new URL(response.url).origin !== new URL(config.apiBaseUrl).origin
  ) {
    throw new SessionBootstrapError("INVALID_RESPONSE");
  }
}
