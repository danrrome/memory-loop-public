import { useSyncExternalStore } from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
import {
  messages,
  subscribeLanguage,
  languageSnapshot,
} from "../locales/messages";
export { messages } from "../locales/messages";
export type { Language } from "../locales/messages";
export function useMessages() {
  const fallback = useSyncExternalStore(
    subscribeLanguage,
    languageSnapshot,
    languageSnapshot,
  );
  return messages(useAuthSession().profile?.interface_language || fallback);
}
export function failureText(
  code: string | null,
  t: ReturnType<typeof messages>,
  uncertain = false,
) {
  if (!code) return null;
  if (code === "AI_CONSENT_REQUIRED")
    return t("first_allow_sharing_material_with_ai_in_data_and_p_52db68");
  if (code === "OFFLINE")
    return t("offline_reconnect_to_edit_data_or_grade_a_card_4f402d");
  if (uncertain)
    return t("no_confirmation_received_retry_the_request_it_will_2b27b9");
  if (["SESSION_CHANGED", "UNAUTHENTICATED"].includes(code))
    return t("your_session_changed_sign_in_again_345df2");
  return code === "STALE_VERSION"
    ? t("changed_on_another_device_refresh_before_saving_b3e227")
    : code === "CONFLICT"
      ? t("the_name_is_taken_or_this_action_is_unavailable_adde25")
      : code === "INVALID_REQUEST"
        ? t("check_the_entered_values_4b483d")
        : code === "NOT_FOUND"
          ? t("this_deck_is_unavailable_refresh_the_list_80c6c5")
          : t("could_not_complete_the_request_check_the_connectio_723569");
}
