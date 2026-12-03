import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { getAuthRuntimeConfig } from "../auth/client-instance";
import { useMutation } from "../product/useMutation";
import { useMessages, failureText } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
type Consent = { external_ai: boolean; policy_version: string };
const isConsent = (v: unknown): v is Consent =>
  typeof (v as any)?.external_ai === "boolean" &&
  typeof (v as any)?.policy_version === "string";
export function AiConsent() {
  const auth = useAuthSession(),
    t = useMessages(),
    mutation = useMutation(isConsent),
    [value, setValue] = useState<Consent | null>(null);
  useEffect(() => {
    let active = true;
    if (auth.api && auth.profile)
      void auth.api
        .request(auth.profile.id, "/account/privacy", isConsent)
        .then((v) => {
          if (active) setValue(v);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth.api, auth.profile?.id, auth.refreshEpoch]);
  async function change() {
    if (!value) return;
    const result = await mutation.save("PATCH", "/account/privacy", {
      external_ai: !value.external_ai,
      policy_version: value.policy_version,
    });
    if (result) setValue(result);
  }
  return (
    <>
      <AppText variant="heading">{t("external_ai_4adb8f")}</AppText>
      <AppText>
        {t("only_when_you_request_ai_openai_receives_the_word__a87f36")}
      </AppText>
      <AppText>
        {t("revoking_stops_new_requests_and_pending_results_ma_68c9c5")}
      </AppText>
      <AppButton
        requiresConnection
        secondary
        loading={mutation.busy}
        disabled={!value}
        label={
          value?.external_ai
            ? t("revoke_ai_permission_3c62c8")
            : t("allow_sharing_material_with_openai_78821f")
        }
        onPress={() => void change()}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        secondary
        label={t("privacy_policy_ee0740")}
        onPress={() => {
          const base = getAuthRuntimeConfig()?.apiBaseUrl;
          if (base) void Linking.openURL(new URL("/privacy", base).href);
        }}
      />
    </>
  );
}
