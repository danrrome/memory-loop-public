import { LanguagePicker } from "../../src/locales/LanguagePicker";
import { useMessages } from "../../src/product/i18n";
import { useRef, useState } from "react";
import { Link } from "expo-router";
import * as Linking from "expo-linking";
import { Pressable, View } from "react-native";
import {
  getAuthRuntimeConfig,
  getSupabaseAuthClient,
} from "../../src/auth/client-instance";
import {
  requestPasswordReset,
  PasswordResetError,
} from "../../src/auth/password-reset";
import { AuthAttemptLimiter } from "../../src/auth/attempt-limiter";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { FormField } from "../../src/ui/FormField";
import { Panel } from "../../src/ui/Panel";
import { Screen } from "../../src/ui/Screen";
import { colors, spacing } from "../../src/ui/theme";

export default function PasswordReset() {
  const t = useMessages();
  const [client] = useState(getSupabaseAuthClient);
  const config = getAuthRuntimeConfig();
  const configured = Boolean(client && config?.apiBaseUrl);
  const [email, setEmail] = useState("");
  const attemptLimiter = useRef(new AuthAttemptLimiter()).current;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit() {
    if (!client || !config?.apiBaseUrl || busy) return;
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
      const result = await requestPasswordReset(
        (address, redirectTo) =>
          client.auth.resetPasswordForEmail(address, {
            redirectTo,
          }) as Promise<{ error?: unknown }>,
        email,
        Linking.createURL("auth/callback", {
          queryParams: { type: "recovery" },
        }),
      );
      attemptLimiter.reset();
      setMessage(result);
    } catch (reason) {
      if (
        reason instanceof PasswordResetError &&
        reason.code === "REQUEST_FAILED"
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
            : t("could_not_send_the_request_try_again_later_11e6c2"),
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title={t("reset_password_16a792")}
      description={t(
        "we_will_send_a_link_if_this_address_belongs_to_an__012ebe",
      )}
      bottomInset
    >
      <LanguagePicker />
      {!configured ? (
        <Panel>
          <AppText muted>
            {t("sign_in_or_the_server_is_not_configured_no_request_ba43fc")}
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
          editable={configured && !busy}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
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
          label={t("send_link_a9f2bb")}
          onPress={() => void submit()}
          loading={busy}
          disabled={!configured}
        />
      </Panel>
      <View style={{ alignItems: "center", gap: spacing.sm }}>
        <Link href="/auth/sign-in" asChild>
          <Pressable accessibilityRole="link">
            <AppText style={{ color: colors.accent }}>
              {t("back_to_sign_in_59d808")}
            </AppText>
          </Pressable>
        </Link>
      </View>
    </Screen>
  );
}
