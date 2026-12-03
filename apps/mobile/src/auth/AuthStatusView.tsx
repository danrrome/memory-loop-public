import { useMessages } from "../product/i18n";
import { ActivityIndicator, View } from "react-native";
import { AppText } from "../ui/AppText";
import { ErrorState } from "../ui/ErrorState";
import { Screen } from "../ui/Screen";
import { spacing } from "../ui/theme";

export function AuthLoadingView() {
  const t = useMessages();
  return (
    <Screen title="Memory Loop" description={t("restoring_sign_in_de6f79")}>
      <View
        accessible
        accessibilityRole="progressbar"
        style={{ alignItems: "center", gap: spacing.md, padding: spacing.xl }}
      >
        <ActivityIndicator />
        <AppText muted>{t("checking_the_saved_session_5dd2bb")}</AppText>
      </View>
    </Screen>
  );
}

export function AuthUnavailableView({ retry }: { retry: () => void }) {
  const t = useMessages();
  return (
    <Screen title={t("could_not_verify_sign_in_d3495f")}>
      <ErrorState
        onRetry={retry}
        message={t("check_the_server_connection_and_try_again_fd4412")}
      />
    </Screen>
  );
}
