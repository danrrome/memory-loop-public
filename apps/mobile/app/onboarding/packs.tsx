import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { isProfile } from "../../src/auth/session-api";
import { useMutation } from "../../src/product/useMutation";
import { useMessages, failureText } from "../../src/product/i18n";
import { PackPicker } from "../../src/starter/PackPicker";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
export default function Packs() {
  const auth = useAuthSession(),
    t = useMessages(),
    mutation = useMutation(isProfile);
  async function finish() {
    const p = await mutation.save("PATCH", "/me", {
      expected_version: auth.profile!.version,
      onboarding_completed: true,
    });
    if (p) auth.acceptProfile(p);
  }
  return (
    <Screen
      title={t("starter_packs_3898f2")}
      description={t("step_3_of_3_first_cards_90d116")}
      bottomInset
    >
      <PackPicker />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={t("continue_to_decks_f0079a")}
        requiresConnection
        loading={mutation.busy}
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
