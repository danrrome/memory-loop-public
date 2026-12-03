import { useMessages } from "../product/i18n";
import { ActivityIndicator, View } from "react-native";
import { AppText } from "../ui/AppText";
import { ErrorState } from "../ui/ErrorState";
import { Screen } from "../ui/Screen";
import { spacing } from "../ui/theme";

export function AuthLoadingView() {
  const t = useMessages();
  return (
    <Screen title="Memory Loop" description={"Opening your collection"}>
      <View
        accessible
        accessibilityRole="progressbar"
        style={{ alignItems: "center", gap: spacing.md, padding: spacing.xl }}
      >
        <ActivityIndicator />
        <AppText muted>{"Reading the local collection"}</AppText>
      </View>
    </Screen>
  );
}

export function AuthUnavailableView({ retry }: { retry: () => void }) {
  const t = useMessages();
  return (
    <Screen title={"Could not open the collection"}>
      <ErrorState
        onRetry={retry}
        message={"Check access to your collection folder and try again."}
      />
    </Screen>
  );
}
