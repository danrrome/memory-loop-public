import { useMessages } from "../../src/product/i18n";
import { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { getSupabaseAuthClient } from "../../src/auth/client-instance";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { updatePassword } from "../../src/auth/password-reset";
import {
  AuthLoadingView,
  AuthUnavailableView,
} from "../../src/auth/AuthStatusView";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { FormField } from "../../src/ui/FormField";
import { Panel } from "../../src/ui/Panel";
import { Screen } from "../../src/ui/Screen";
import { colors } from "../../src/ui/theme";

export default function NewPassword() {
  const t = useMessages();
  const auth = useAuthSession();
  const [client] = useState(getSupabaseAuthClient);
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (auth.status === "loading") return <AuthLoadingView />;
  if (auth.status === "unavailable")
    return <AuthUnavailableView retry={auth.retry} />;
  if (auth.status !== "signed-in" || !auth.passwordRecovery)
    return <Redirect href="/auth/sign-in" />;
  if (!client) return <Redirect href="/auth/sign-in" />;
  const activeClient = client;

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updatePassword(
        async (nextPassword) =>
          activeClient.auth.updateUser({ password: nextPassword }),
        password,
        confirmation,
      );
      router.replace("/(tabs)/decks");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : t("could_not_change_your_password_request_another_ema_afc081"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title={t("new_password_eb8ded")}
      description={t("your_password_must_contain_8_to_128_characters_ec0f45")}
      bottomInset
    >
      <Panel>
        <FormField
          label={t("new_password_eb8ded")}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          editable={!busy}
        />
        <FormField
          label={t("repeat_password_58163d")}
          value={confirmation}
          onChangeText={setConfirmation}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          editable={!busy}
        />
        {error ? (
          <AppText accessibilityRole="alert" style={{ color: colors.danger }}>
            {error}
          </AppText>
        ) : null}
        <AppButton
          label={t("save_password_befa5c")}
          onPress={() => void submit()}
          loading={busy}
        />
      </Panel>
    </Screen>
  );
}
