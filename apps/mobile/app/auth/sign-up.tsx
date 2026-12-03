import { LanguagePicker } from "../../src/locales/LanguagePicker";
import { useMessages } from "../../src/product/i18n";
import { useRef, useState } from "react";
import { Link } from "expo-router";
import * as Linking from "expo-linking";
import { Pressable, View } from "react-native";
import { getSupabaseAuthClient } from "../../src/auth/client-instance";
import {
  registerWithEmail,
  RegistrationFormError,
  type SignUpInput,
} from "../../src/auth/register";
import { AuthAttemptLimiter } from "../../src/auth/attempt-limiter";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { FormField } from "../../src/ui/FormField";
import { Panel } from "../../src/ui/Panel";
import { Screen } from "../../src/ui/Screen";
import { colors, spacing } from "../../src/ui/theme";

export default function SignUp() {
  const t = useMessages();
  const [client] = useState(getSupabaseAuthClient);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const attemptLimiter = useRef(new AuthAttemptLimiter()).current;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit() {
    if (!client || busy) return;
    const wait = attemptLimiter.remainingSeconds();
    if (wait) {
      setError(
        t("too_many_attempts_try_again_in_value_seconds_8c3d24", { v0: wait }),
      );
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await registerWithEmail(
        (input: SignUpInput) => client.auth.signUp(input),
        email,
        password,
        Linking.createURL("auth/callback"),
      );
      attemptLimiter.reset();
      setMessage(result.message);
    } catch (reason) {
      if (
        reason instanceof RegistrationFormError &&
        reason.code === "SIGNUP_FAILED"
      ) {
        const seconds = attemptLimiter.recordFailure();
        setError(
          t("could_not_send_the_request_try_again_in_value_seco_cf8178", {
            v0: seconds,
          }),
        );
      } else
        setError(
          reason instanceof Error
            ? reason.message
            : t("could_not_send_the_email_try_again_later_12becc"),
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title={t("create_account_25028b")}
      description={t(
        "your_collection_and_progress_will_require_sign_in_29e267",
      )}
      bottomInset
    >
      <LanguagePicker />
      {!client ? (
        <Panel>
          <AppText variant="heading">
            {t("sign_in_is_not_configured_yet_ab4a4d")}
          </AppText>
          <AppText muted>
            {t("sign_up_needs_a_supabase_auth_project_this_form_do_81697d")}
          </AppText>
        </Panel>
      ) : null}
      <Panel>
        <FormField
          label={t("email_f4b9d3")}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          editable={Boolean(client) && !busy}
          returnKeyType="next"
        />
        <FormField
          label={t("password_1a28d4")}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          editable={Boolean(client) && !busy}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
          hint={t("8_to_128_characters_8cb262")}
        />
        {error ? (
          <AppText accessibilityRole="alert" style={{ color: colors.danger }}>
            {error}
          </AppText>
        ) : null}
        {message ? (
          <AppText
            accessibilityRole="alert"
            style={{ color: colors.successInk }}
          >
            {message}
          </AppText>
        ) : null}
        <AppButton
          label={t("create_account_25028b")}
          onPress={() => void submit()}
          loading={busy}
          disabled={!client}
        />
        {client ? (
          <AppText muted>
            {t("use_the_email_link_to_confirm_your_address_and_ret_2d1936")}
          </AppText>
        ) : null}
      </Panel>
      <View style={{ alignItems: "center", gap: spacing.sm }}>
        <Link href="/auth/sign-in" asChild>
          <Pressable accessibilityRole="link">
            <AppText style={{ color: colors.accent }}>
              {t("already_have_an_account_sign_in_a4725c")}
            </AppText>
          </Pressable>
        </Link>
      </View>
    </Screen>
  );
}
