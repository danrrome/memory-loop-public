import { useRouter } from "expo-router";
import { useState } from "react";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { isProfile } from "../../src/auth/session-api";
import { useMutation } from "../../src/product/useMutation";
import { useMessages, failureText } from "../../src/product/i18n";
import { StudyFields } from "../../src/product/StudyFields";
import {
  deviceTimeZone,
  validPreferences,
  type StudyLanguage,
} from "../../src/product/preferences";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
export default function Study() {
  const router = useRouter();
  const auth = useAuthSession(),
    t = useMessages(),
    mutation = useMutation(isProfile);
  const [languages, setLanguages] = useState<StudyLanguage[]>(
    auth.profile?.study_languages || ["en"],
  );
  const [zone, setZone] = useState(deviceTimeZone);
  async function finish() {
    const profile = await mutation.save("PATCH", "/me", {
      expected_version: auth.profile!.version,
      study_languages: languages,
      study_time_zone: zone.trim(),
    });
    if (profile) {
      auth.acceptProfile(profile);
      router.push("/onboarding/packs");
    }
  }
  return (
    <Screen
      title={t("your_study_590358")}
      description={t("step_2_of_3_your_routine_629b6d")}
      bottomInset
    >
      <StudyFields
        language={auth.profile!.interface_language}
        languages={languages}
        zone={zone}
        onLanguages={setLanguages}
        onZone={setZone}
        disabled={mutation.locked}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={t("continue_e5bd2a")}
        requiresConnection
        loading={mutation.busy}
        disabled={!mutation.uncertain && !validPreferences(languages, zone)}
        onPress={() => void finish()}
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
