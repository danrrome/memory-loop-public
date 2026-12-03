import { useState } from "react";
import { ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useAuthSession } from "../src/auth/AuthSessionProvider";
import { useRollout } from "../src/product/RolloutProvider";
import { useMessages } from "../src/product/i18n";
import { Screen } from "../src/ui/Screen";
import { Panel } from "../src/ui/Panel";
import { AppText } from "../src/ui/AppText";
import { AppButton } from "../src/ui/AppButton";
import { colors } from "../src/ui/theme";

export default function PreparingCollection() {
  const auth = useAuthSession(), rollout = useRollout(), t = useMessages(), router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const checking = rollout.phase === "checking" || rollout.phase === "idle";
  const unavailable = rollout.phase === "failed" || auth.status === "offline";
  async function logout() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await auth.signOut();
      router.replace({ pathname: "/auth/sign-in", params: {
        signedOut: "1", localCleared: result.localSignedOut ? "1" : "0",
        cacheCleared: result.cacheCleared ? "1" : "0", serverRevoked: result.serverRevoked ? "1" : "0",
      } });
    } catch { setError(t("rollout_signout_failed")); }
    finally { setBusy(false); }
  }
  return <Screen title={t(checking ? "rollout_check_title" : "rollout_preparing_title")} bottomInset>
    <Panel>
      {checking ? <ActivityIndicator color={colors.accent} accessibilityLabel={t("rollout_check_title")} /> : null}
      <AppText>{t(unavailable ? "rollout_unavailable" : checking ? "rollout_check_description" : "rollout_preparing_description")}</AppText>
      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
      <AppButton label={t("rollout_refresh")} onPress={rollout.retry} disabled={checking || busy} secondary />
      <AppButton label={t("rollout_signout")} onPress={() => void logout()} loading={busy} secondary />
    </Panel>
  </Screen>;
}
