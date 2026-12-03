import { useSyncExternalStore } from "react";
import { Choices } from "../ui/Choices";
import {
  chooseLanguage,
  languageSnapshot,
  subscribeLanguage,
} from "./preference";
import { messages, type Language } from "./messages";
export function LanguagePicker() {
  const language = useSyncExternalStore(
      subscribeLanguage,
      languageSnapshot,
      languageSnapshot,
    ),
    t = messages(language);
  return (
    <Choices
      label={t("interface_language_public")}
      options={[
        { value: "ru", label: "Русский" },
        { value: "en", label: "English" },
      ]}
      selected={[language]}
      onChange={(value) => chooseLanguage(value as Language)}
    />
  );
}
