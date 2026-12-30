import { isPersonal } from "../personal/edition";
import { Choices } from "../ui/Choices";
import { FormField } from "../ui/FormField";
import { AppText } from "../ui/AppText";
import { messages, type Language } from "./i18n";
import {
  toggleLanguage,
  validTimeZone,
  type StudyLanguage,
} from "./preferences";
export function StudyFields({
  language,
  languages,
  zone,
  onLanguages,
  onZone,
  disabled = false,
}: {
  language: Language;
  languages: StudyLanguage[];
  zone: string;
  onLanguages: (value: StudyLanguage[]) => void;
  onZone: (value: string) => void;
  disabled?: boolean;
}) {
  const t = messages(language);
  return (
    <>
      {!isPersonal && <Choices
        multiple
        label={t("study_languages_9992fd")}
        selected={languages}
        options={[
          { value: "en", label: t("english_392b97") },
          { value: "ja", label: t("japanese_7607ea") },
        ]}
        onChange={(v) =>
          onLanguages(toggleLanguage(languages, v as StudyLanguage))
        }
        disabled={disabled}
      />}
      {!languages.length ? (
        <AppText>{t("choose_at_least_one_language_0f964c")}</AppText>
      ) : null}
      <FormField
        label={t("study_time_zone_73661a")}
        value={zone}
        onChangeText={onZone}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="Europe/Kyiv"
        error={
          validTimeZone(zone)
            ? undefined
            : t("enter_an_iana_zone_such_as_europe_kyiv_9b1919")
        }
      />
      <Choices
        label={t("quick_choices_e2b7f8")}
        selected={[zone]}
        disabled={disabled}
        onChange={onZone}
        options={["UTC", "Europe/Kyiv", "Europe/London", "Asia/Tokyo"].map(
          (value) => ({ value, label: value }),
        )}
      />
      <AppText muted variant="caption">
        {t("the_server_uses_this_zone_for_the_study_day_and_da_0414da")}
      </AppText>
    </>
  );
}
