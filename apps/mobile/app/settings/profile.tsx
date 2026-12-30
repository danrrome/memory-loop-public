import { isPersonal } from "../../src/personal/edition";
import { TypingHints } from "../../src/product/TypingHints";
import { useState } from "react";
import { useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { isProfile, type ProductProfile } from "../../src/auth/session-api";
import { useMutation } from "../../src/product/useMutation";
import { messages, failureText, type Language } from "../../src/product/i18n";
import { StudyFields } from "../../src/product/StudyFields";
import {
  validPreferences,
  reviewRetentionOptions,
  validReviewRetention,
  type StudyLanguage,
} from "../../src/product/preferences";
import { Screen } from "../../src/ui/Screen";
import { FormField } from "../../src/ui/FormField";
import { Choices } from "../../src/ui/Choices";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
export default function EditProfile() {
  const auth = useAuthSession(),
    router = useRouter(),
    mutation = useMutation(isProfile);
  const [version, setVersion] = useState(auth.profile!.version),
    [name, setName] = useState(auth.profile!.display_name);
  const [language, setLanguage] = useState<Language>(
      auth.profile!.interface_language,
    ),
    [translation, setTranslation] = useState<Language>(
      auth.profile!.translation_language,
    );
  const [languages, setLanguages] = useState<StudyLanguage[]>(
      auth.profile!.study_languages,
    ),
    [zone, setZone] = useState(auth.profile!.study_time_zone);
  const [again,setAgain] = useState(String(auth.profile!.again_delay_minutes ?? 1));
  const [hints,setHints]=useState<boolean | null>(auth.profile!.typing_hints ?? true);
  const [retention, setRetention] = useState(auth.profile!.request_retention ?? 0.9);
  const [reloadError, setReloadError] = useState(false),
    [reloading, setReloading] = useState(false);
  const t = messages(language),
    options = [
      { value: "ru", label: "Русский" },
      { value: "en", label: "English" },
    ];
  const frequencyLabels = ['review_frequency_0', 'review_frequency_1', 'review_frequency_2', 'review_frequency_3', 'review_frequency_4'] as const;
  function reset(p: ProductProfile) {
    setVersion(p.version);
    setName(p.display_name);
    setLanguage(p.interface_language);
    setTranslation(p.translation_language);
    setLanguages(p.study_languages);
    setZone(p.study_time_zone);
    setAgain(String(p.again_delay_minutes ?? 1));
    setRetention(p.request_retention ?? 0.9);
    setHints(p.typing_hints ?? true);
  }
  async function reload() {
    if (!auth.api || reloading || mutation.locked) return;
    setReloading(true);
    setReloadError(false);
    try {
      const p = await auth.api.request(auth.profile!.id, "/me", isProfile);
      auth.acceptProfile(p);
      reset(p);
    } catch {
      setReloadError(true);
    } finally {
      setReloading(false);
    }
  }
  async function save() {
    const p = await mutation.save("PATCH", "/me", {
      expected_version: version,
      display_name: name.trim(),
      interface_language: language,
      translation_language: translation,
      study_languages: languages,
      study_time_zone: zone.trim(),
      again_delay_minutes: Number(again),
      request_retention: retention,
      ...(isPersonal ? {typing_hints:hints} : {}),
    });
    if (p) {
      auth.acceptProfile(p);
      router.replace("/(tabs)/profile");
    }
  }
  return (
    <Screen title={t("profile_settings_fad106")} bottomInset>
      <FormField
        label={t("name_47d8a9")}
        value={name}
        onChangeText={setName}
        editable={!mutation.locked && !reloading}
        maxLength={80}
      />
      <Choices
        label={t("interface_language_9f4b06")}
        selected={[language]}
        options={options}
        onChange={(v) => setLanguage(v as Language)}
        disabled={mutation.locked || reloading}
      />
      <Choices
        label={t("translation_language_3e8aef")}
        selected={[translation]}
        options={options}
        onChange={(v) => setTranslation(v as Language)}
        disabled={mutation.locked || reloading}
      />
      <StudyFields
        language={language}
        languages={languages}
        zone={zone}
        onLanguages={setLanguages}
        onZone={setZone}
        disabled={mutation.locked || reloading}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <FormField label={t('again_delay_label')} value={again} onChangeText={setAgain} keyboardType="number-pad" maxLength={4} editable={!mutation.locked&&!reloading}/>
      <Choices
        label={t('review_frequency_label')}
        selected={[String(retention)]}
        options={reviewRetentionOptions.map((value, index) => ({
          value: String(value),
          label: t(frequencyLabels[index]),
        }))}
        onChange={value => setRetention(Number(value))}
        disabled={mutation.locked || reloading}
      />
      <AppText muted>{t('review_frequency_help')}</AppText>
      {isPersonal && <TypingHints global value={hints} onChange={setHints} disabled={mutation.locked || reloading}/>}
      {reloadError ? (
        <AppText>{t("could_not_refresh_your_profile_d43bdb")}</AppText>
      ) : null}
      <AppButton
        label={t("save_945c93")}
        requiresConnection
        loading={mutation.busy}
        disabled={
          reloading ||
          (!mutation.uncertain &&
            (!name.trim() || !validPreferences(languages, zone) || !validReviewRetention(retention) || !/^[1-9]\d{0,3}$/.test(again) || Number(again)>1440))
        }
        onPress={() => void save()}
      />
      <AppButton
        secondary
        label={t("reload_saved_settings_dfea5b")}
        loading={reloading}
        disabled={mutation.busy || mutation.uncertain}
        onPress={() => void reload()}
      />
      <AppButton
        secondary
        label={t("back_67e3d1")}
        disabled={mutation.busy}
        onPress={() => router.replace("/(tabs)/profile")}
      />
    </Screen>
  );
}
