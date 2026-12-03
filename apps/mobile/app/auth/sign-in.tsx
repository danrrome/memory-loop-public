import { LanguagePicker } from "../../src/locales/LanguagePicker";
import { useMessages } from "../../src/product/i18n";
import { useRef, useState } from "react";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import {
  getAuthRuntimeConfig,
  getSupabaseAuthClient,
} from "../../src/auth/client-instance";
import {
  signInWithEmail,
  SignInFormError,
  type SignInCredentials,
} from "../../src/auth/login";
import { AuthAttemptLimiter } from "../../src/auth/attempt-limiter";
import { establishProductSession } from "../../src/auth/session-api";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { FormField } from "../../src/ui/FormField";
import { Panel } from "../../src/ui/Panel";
import { Screen } from "../../src/ui/Screen";
import { colors, spacing } from "../../src/ui/theme";

export default function SignIn() {
  const t = useMessages();
  const [client] = useState(getSupabaseAuthClient);
  const config = getAuthRuntimeConfig();
  const router = useRouter();
  const params = useLocalSearchParams<{
    signedOut?: string | string[];
    deletionRequested?: string | string[];
    localCleared?: string | string[];
    cacheCleared?: string | string[];
    serverRevoked?: string | string[];
  }>();
  const queryFirst = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const signedOut = queryFirst(params.signedOut) === "1";
  const localCleared = queryFirst(params.localCleared) === "1";
  const cacheFailed = queryFirst(params.cacheCleared) === "0";
  const serverRevoked = queryFirst(params.serverRevoked) === "1";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const attemptLimiter = useRef(new AuthAttemptLimiter()).current;
  const [busy, setBusy] = useState(false);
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
    try {
      await signInWithEmail(
        async (credentials: SignInCredentials) => {
          const { data, error: providerError } =
            await client.auth.signInWithPassword(credentials);
          return {
            accessToken: data.session?.access_token,
            error: providerError,
          };
        },
        (accessToken) => establishProductSession(config, accessToken),
        email,
        password,
      );
      attemptLimiter.reset();
      router.replace("/(tabs)/decks");
    } catch (reason) {
      if (
        reason instanceof SignInFormError &&
        reason.code === "SIGN_IN_FAILED"
      ) {
        const seconds = attemptLimiter.recordFailure();
        setError(
          t("could_not_sign_in_check_your_email_password_and_em_3dcc69", {
            v0: seconds,
          }),
        );
      } else
        setError(
          reason instanceof Error
            ? reason.message
            : t("could_not_sign_in_try_again_later_4b1cb1"),
        );
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  const configured = Boolean(client && config?.apiBaseUrl);
  return (
    <Screen
      title={t("sign_in_954917")}
      description={t("continue_studying_your_collection_1d932c")}
      bottomInset
    >
      <LanguagePicker />
      {!configured ? (
        <Panel>
          <AppText variant="heading">
            {t("sign_in_is_not_configured_yet_ab4a4d")}
          </AppText>
          <AppText muted>
            {t("a_supabase_auth_project_and_product_server_address_af48ac")}
          </AppText>
        </Panel>
      ) : null}
      <Panel>
        {queryFirst(params.deletionRequested) === "1" ? (
          <AppText>
            {t("deletion_requested_access_is_closed_and_data_delet_4102e7")}
          </AppText>
        ) : null}
        {signedOut ? (
          <AppText
            accessibilityRole="alert"
            style={{ color: localCleared ? colors.successInk : colors.danger }}
          >
            {!localCleared
              ? t("check_this_device_local_storage_did_not_confirm_se_8b88bb")
              : serverRevoked
                ? t("you_have_signed_out_on_this_device_7a2dde")
                : t(
                    "you_have_signed_out_on_this_device_the_server_coul_11a987",
                  )}
          </AppText>
        ) : null}
        {signedOut && cacheFailed ? (
          <AppText accessibilityRole="alert">
            {t("local_copy_removal_could_not_be_confirmed_clear_ap_9231da")}
          </AppText>
        ) : null}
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
          returnKeyType="next"
        />
        <FormField
          label={t("password_1a28d4")}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          editable={configured && !busy}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
        {error ? (
          <AppText accessibilityRole="alert" style={{ color: colors.danger }}>
            {error}
          </AppText>
        ) : null}
        <AppButton
          label={t("sign_in_954917")}
          onPress={() => void submit()}
          loading={busy}
          disabled={!configured}
        />
        {configured ? (
          <Link href="/auth/password-reset" asChild>
            <Pressable accessibilityRole="link">
              <AppText style={{ color: colors.accent, textAlign: "center" }}>
                {t("forgot_password_8c8cf2")}
              </AppText>
            </Pressable>
          </Link>
        ) : null}
      </Panel>
      <View style={{ alignItems: "center", gap: spacing.sm }}>
        <Link href="/auth/sign-up" asChild>
          <Pressable accessibilityRole="link">
            <AppText style={{ color: colors.accent }}>
              {t("create_account_25028b")}
            </AppText>
          </Pressable>
        </Link>
      </View>
    </Screen>
  );
}
