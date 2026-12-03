import { useEffect } from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { chooseLanguage, loadLanguagePreference } from "./preference";
export function LocaleSync() {
  const profile = useAuthSession().profile;
  const language =
    profile && (profile.onboarding_completed || profile.version > 1)
      ? profile.interface_language
      : undefined;
  useEffect(() => {
    void loadLanguagePreference();
  }, []);
  useEffect(() => {
    if (language) chooseLanguage(language);
  }, [language]);
  return null;
}
