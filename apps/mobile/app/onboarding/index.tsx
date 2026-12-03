import { languageSnapshot } from "../../src/locales/messages";
import { useState } from "react";
import { useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { isProfile } from "../../src/auth/session-api";
import { useMutation } from "../../src/product/useMutation";
import { messages, failureText, type Language } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { Choices } from "../../src/ui/Choices";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
export default function Languages() {
  const auth = useAuthSession(),
    router = useRouter();
  const [language, setLanguage] = useState<Language>(
    auth.profile && auth.profile.version > 1
      ? auth.profile.interface_language
      : languageSnapshot(),
  );
  const [translation, setTranslation] = useState<Language>(
    auth.profile?.translation_language || "ru",
  );
  const t = messages(language),
    mutation = useMutation(isProfile);
  const options = [
    { value: "ru", label: "Русский" },
    { value: "en", label: "English" },
  ];
  async function next() {
    const result = await mutation.save("PATCH", "/me", {
      expected_version: auth.profile!.version,
      interface_language: language,
      translation_language: translation,
    });
    if (result) {
      auth.acceptProfile(result);
      router.push("/onboarding/study");
    }
  }
  return (
    <Screen
      title={t("welcome_77d051")}
      description={t("step_1_of_3_your_languages_4345c3")}
      bottomInset
    >
      <Choices
        label={t("interface_language_9f4b06")}
        options={options}
        selected={[language]}
        onChange={(v) => setLanguage(v as Language)}
        disabled={mutation.locked}
      />
      <Choices
        label={t("translation_language_3e8aef")}
        options={options}
        selected={[translation]}
        onChange={(v) => setTranslation(v as Language)}
        disabled={mutation.locked}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={t("continue_e5bd2a")}
        onPress={() => void next()}
        requiresConnection
        loading={mutation.busy}
      />
      {mutation.error === "STALE_VERSION" ? (
        <AppButton
          secondary
          label={t("refresh_profile_e32ffa")}
          onPress={() => void auth.refreshProfile().catch(() => {})}
        />
      ) : null}
    </Screen>
  );
}
