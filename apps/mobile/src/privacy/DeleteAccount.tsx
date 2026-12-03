import { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { FormField } from "../ui/FormField";
import { useMessages } from "../product/i18n";
type Proof = { challenge: string; expires_at: string };
const isProof = (v: unknown): v is Proof =>
  !!v &&
  /^[A-Za-z0-9_-]{43}$/.test((v as Proof).challenge) &&
  Number.isFinite(Date.parse((v as Proof).expires_at));
const isAccepted = (
  v: unknown,
): v is { status: "deletion_requested"; request_id: string } =>
  !!v &&
  (v as any).status === "deletion_requested" &&
  /^[0-9a-f-]{36}$/.test((v as any).request_id);
export function DeleteAccount() {
  const auth = useAuthSession(),
    router = useRouter(),
    t = useMessages(),
    owner = auth.profile?.id;
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState(""),
    [proof, setProof] = useState<Proof | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [available, setAvailable] = useState(false);
  const requestId = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    if (auth.api && owner)
      void auth.api
        .request(
          owner,
          "/account/privacy",
          (v: unknown): v is { deletion_available: boolean } =>
            typeof (v as any)?.deletion_available === "boolean",
        )
        .then((v) => {
          if (active) setAvailable(v.deletion_available);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth.api, owner, auth.refreshEpoch]);
  async function verify() {
    if (!auth.api || !owner || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await auth.api.request(
        owner,
        "/account/deletion/verify",
        isProof,
        {
          method: "POST",
          path: "/account/deletion/verify",
          key: randomUUID(),
          body: { email, password },
        },
      );
      setProof(result);
      requestId.current = randomUUID();
    } catch {
      setError(t("could_not_verify_your_identity_check_email_passwor_0667db"));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  async function remove() {
    if (
      !auth.api ||
      !owner ||
      !proof ||
      !requestId.current ||
      confirmation !== "DELETE" ||
      busy
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await auth.api.request(
        owner,
        "/account/deletion",
        isAccepted,
        {
          method: "POST",
          path: "/account/deletion",
          key: requestId.current,
          body: { challenge: proof.challenge, confirmation },
        },
      );
      if (result.request_id !== requestId.current)
        throw Error("Invalid receipt");
      await auth.signOut();
      router.replace({
        pathname: "/auth/sign-in",
        params: { deletionRequested: "1" },
      });
    } catch {
      setError(t("no_confirmation_received_retry_this_request_withou_73c018"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <AppText variant="heading">{t("delete_account_033a0c")}</AppText>
      <AppText>
        {t("access_ends_immediately_decks_notes_cards_answers__425390")}
      </AppText>
      {!available ? (
        <AppText>
          {t("account_deletion_is_currently_unavailable_please_t_68c67f")}
        </AppText>
      ) : (
        <>
          {!proof ? (
            <>
              <FormField
                label={t("account_email_9e2b35")}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                editable={!busy}
              />
              <FormField
                label={t("password_to_confirm_ceaf1b")}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                editable={!busy}
              />
              <AppButton
                requiresConnection
                secondary
                label={t("verify_identity_174876")}
                loading={busy}
                disabled={!email || !password}
                onPress={() => void verify()}
              />
            </>
          ) : (
            <>
              <FormField
                label={t("type_delete_152d9c")}
                value={confirmation}
                onChangeText={setConfirmation}
                autoCapitalize="characters"
                editable={!busy}
              />
              <AppButton
                requiresConnection
                danger
                label={t("delete_account_permanently_71f8e0")}
                loading={busy}
                disabled={confirmation !== "DELETE"}
                onPress={() => void remove()}
              />
              <AppButton
                secondary
                label={t("verify_identity_again_87dd4b")}
                disabled={busy}
                onPress={() => {
                  setProof(null);
                  setConfirmation("");
                  requestId.current = null;
                }}
              />
            </>
          )}
        </>
      )}
      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
    </>
  );
}
