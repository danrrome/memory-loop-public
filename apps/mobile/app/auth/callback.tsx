import { useMessages } from "../../src/product/i18n";
import { useEffect, useRef, useState } from "react";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import {
  getAuthRuntimeConfig,
  getSupabaseAuthClient,
} from "../../src/auth/client-instance";
import {
  confirmationCodeFromParams,
  EmailConfirmationError,
  confirmEmailAndBootstrap,
  CallbackAttempts,
} from "../../src/auth/confirmation";
import {
  exchangeRecoveryCode,
  PasswordResetError,
} from "../../src/auth/password-reset";
import {
  establishProductSession,
  SessionBootstrapError,
} from "../../src/auth/session-api";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Panel } from "../../src/ui/Panel";
import { Screen } from "../../src/ui/Screen";
import { colors, spacing } from "../../src/ui/theme";

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function AuthCallback() {
  const t = useMessages();
  const params = useLocalSearchParams<{
    code?: string | string[];
    error?: string | string[];
    type?: string | string[];
    access_token?: string | string[];
    refresh_token?: string | string[];
  }>();
  const code = (() => {
    try {
      return confirmationCodeFromParams(params);
    } catch {
      return null;
    }
  })();
  const recovery = first(params.type) === "recovery";
  const client = getSupabaseAuthClient();
  const config = getAuthRuntimeConfig();
  const router = useRouter();
  const attempts = useRef(
    new CallbackAttempts<{ kind: "recovery" | "confirmed"; name?: string }>(),
  );
  const [state, setState] = useState<
    "working" | "success" | "recovery" | "failed" | "unconfigured"
  >("working");
  const [message, setMessage] = useState(
    t("checking_the_link_and_confirming_your_email_33e667"),
  );

  useEffect(() => {
    if (!code) {
      setState("failed");
      setMessage(
        t("this_confirmation_link_is_invalid_or_has_already_b_18080b"),
      );
      return;
    }
    if (!client || !config?.apiBaseUrl) {
      setState("unconfigured");
      setMessage(
        t("sign_in_needs_a_configured_authentication_service__7725a9"),
      );
      return;
    }
    let active = true;
    setState("working");
    const operation = attempts.current.run(
      code,
      recovery ? "recovery" : "confirmation",
      async () => {
        if (recovery) {
          await exchangeRecoveryCode(code, async (authCode) => {
            const { data, error: exchangeError } =
              await client.auth.exchangeCodeForSession(authCode);
            return {
              accessToken: data.session?.access_token,
              error: exchangeError,
            };
          });
          return { kind: "recovery" };
        }
        const profile = await confirmEmailAndBootstrap(
          code,
          async (authCode) => {
            const { data, error: exchangeError } =
              await client.auth.exchangeCodeForSession(authCode);
            return {
              accessToken: data.session?.access_token,
              error: exchangeError,
            };
          },
          (accessToken) => establishProductSession(config, accessToken),
        );
        return { kind: "confirmed", name: profile.display_name };
      },
    );
    void operation
      .then((result) => {
        if (active) {
          setState(result.kind === "recovery" ? "recovery" : "success");
          setMessage(
            result.kind === "recovery"
              ? t("link_confirmed_choose_a_new_password_f3ecae")
              : t("email_confirmed_welcome_value_97e3d3", {
                  v0: result.name || "",
                }),
          );
        }
      })
      .catch((reason) => {
        if (!active) return;
        setState("failed");
        setMessage(
          reason instanceof PasswordResetError ||
            reason instanceof EmailConfirmationError ||
            reason instanceof SessionBootstrapError
            ? reason.message
            : t("could_not_confirm_your_email_request_another_email_17cbb6"),
        );
      });
    return () => {
      active = false;
    };
  }, [client, code, config, recovery]);

  return (
    <Screen
      title={
        recovery
          ? t("password_recovery_3347e6")
          : t("email_confirmation_5a4d5c")
      }
      description={
        recovery
          ? t("verifying_your_password_reset_link_a13aef")
          : t("this_link_confirms_your_email_and_opens_your_accou_f41488")
      }
      bottomInset
    >
      <Panel>
        <AppText
          accessibilityRole="alert"
          style={{
            color:
              state === "success"
                ? colors.successInk
                : state === "failed"
                  ? colors.danger
                  : colors.ink,
          }}
        >
          {message}
        </AppText>
        {state === "working" ? (
          <AppText muted>
            {t("keep_the_app_open_until_this_finishes_6b7758")}
          </AppText>
        ) : null}
        {state === "success" ? (
          <AppButton
            label={t("continue_e5bd2a")}
            onPress={() => router.replace("/(tabs)/decks")}
          />
        ) : null}
        {state === "recovery" ? (
          <AppButton
            label={t("choose_a_new_password_5afd5e")}
            onPress={() => router.replace("/auth/new-password")}
          />
        ) : null}
      </Panel>
      {state !== "working" && state !== "success" && state !== "recovery" ? (
        <View style={{ alignItems: "center", gap: spacing.sm }}>
          <Link
            href={recovery ? "/auth/password-reset" : "/auth/sign-up"}
            asChild
          >
            <Pressable accessibilityRole="link">
              <AppText style={{ color: colors.accent }}>
                {recovery
                  ? t("request_another_email_889161")
                  : t("back_to_sign_up_c0a26e")}
              </AppText>
            </Pressable>
          </Link>
        </View>
      ) : null}
    </Screen>
  );
}
