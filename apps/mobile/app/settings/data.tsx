import { AiConsent } from "../../src/privacy/AiConsent";
import { DeleteAccount } from "../../src/privacy/DeleteAccount";
import { Exports } from "../../src/privacy/Exports";
import { useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { useMessages } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { Panel } from "../../src/ui/Panel";
export default function DataSettings() {
  const auth = useAuthSession(),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("data_and_privacy_61d56f")} bottomInset>
      <Panel>
        <AppText variant="heading">{auth.profile?.display_name}</AppText>
        <AppText>
          {t("decks_notes_files_and_learning_history_belong_to_y_731076")}
        </AppText>
      </Panel>
      <Panel>
        <AppText variant="heading">{t("on_device_copies_59835c")}</AppText>
        <AppText>
          {t("the_app_caches_opened_material_for_offline_viewing_60ada2")}
        </AppText>
      </Panel>
      <Panel>
        <AppText variant="heading">{t("your_data_fbc68c")}</AppText>
        <AppText>
          {t("export_creates_a_separate_copy_account_deletion_en_9281a0")}
        </AppText>
      </Panel>
      <AiConsent />
      <Exports />
      <DeleteAccount />
      <AppButton
        secondary
        label={t("back_to_profile_c0fdb4")}
        onPress={() => router.replace("/(tabs)/profile")}
      />
    </Screen>
  );
}
