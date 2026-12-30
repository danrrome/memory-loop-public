import { isPersonal } from "../../src/personal/edition";
import { personalFolderLabel } from "../../src/personal/storage";
import { useMessages, failureText } from "../../src/product/i18n";
import { useProfileRefresh } from "../../src/product/useProfileRefresh";
import { useState } from "react";
import { useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { Screen } from "../../src/ui/Screen";
import { Panel } from "../../src/ui/Panel";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
export default function Profile() {
  const router = useRouter();
  const auth = useAuthSession();
  const t = useMessages(),
    remote = useProfileRefresh(),
    profile = auth.profile!;
  const [busy, setBusy] = useState(false);
  async function logout() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await auth.signOut();
      router.replace({
        pathname: "/auth/sign-in",
        params: {
          signedOut: "1",
          localCleared: result.localSignedOut ? "1" : "0",
          cacheCleared: result.cacheCleared ? "1" : "0",
          serverRevoked: result.serverRevoked ? "1" : "0",
        },
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen
      title={t("profile_956a22")}
      description={t(isPersonal ? "personal_local_description" : "your_study_across_devices_cae429")}
    >
      <Panel>
        <AppText variant="heading">{profile.display_name}</AppText>
        <AppText muted>{t(isPersonal ? "personal_files_help" : "personal_collection_a3a4b1")}</AppText>
        {isPersonal ? <AppText>{t("personal_folder_location", { path: personalFolderLabel() })}</AppText> : null}
      </Panel>
      <Panel>
        <AppText>
          {t("interface_84f1dd")}:{" "}
          {profile.interface_language === "ru" ? "Русский" : "English"}
        </AppText>
        <AppText>
          {t("translation_e41fa9")}:{" "}
          {profile.translation_language === "ru" ? "Русский" : "English"}
        </AppText>
        <AppText>
          {t("studying_79f6c7")}:{" "}
          {isPersonal ? t("english_392b97") : profile.study_languages
            .map((l) =>
              l === "en" ? t("english_392b97") : t("japanese_7607ea"),
            )
            .join(", ")}
        </AppText>
        <AppText>
          {t("study_zone_f9a6ca")}: {profile.study_time_zone}
        </AppText>
      </Panel>
      <AppButton
        label={t("edit_settings_2385d7")}
        onPress={() => router.push("/settings/profile")}
      />
      {isPersonal ? <AppButton secondary testID="schedule-rollback" label={t("rollback_title")}
        onPress={() => router.push("/settings/rollback")} /> : null}
      {isPersonal ? <AppButton secondary label={t("personal_ai_settings")} onPress={() => router.push("/settings/openai")}/> : null}
      {remote.error ? <AppText>{failureText(remote.error, t)}</AppText> : null}
      <AppButton
        secondary
        label={t("refresh_profile_e32ffa")}
        loading={remote.busy}
        onPress={() => void remote.refresh()}
      />
      {!isPersonal ? <AppButton
        secondary
        label={t("data_and_privacy_61d56f")}
        onPress={() => router.push("/settings/data")}
      /> : null}
      <AppButton
        secondary
        label={t("font_licenses_403788")}
        onPress={() => router.push("/licenses")}
      />
      {!isPersonal ? <AppButton
        secondary
        label={t("sign_out_on_this_device_2adc4d")}
        onPress={() => void logout()}
        loading={busy}
      /> : null}
    </Screen>
  );
}
