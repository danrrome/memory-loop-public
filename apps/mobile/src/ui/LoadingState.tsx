import { useMessages } from "../product/i18n";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { AppText } from "./AppText";
import { colors, spacing } from "./theme";
export function LoadingState({ label }: { label?: string }) {
  const t = useMessages();
  return (
    <View
      style={styles.state}
      accessibilityState={{ busy: true }}
      accessibilityLiveRegion="polite"
    >
      <ActivityIndicator color={colors.accent} size="large" />
      <AppText muted>{label || t("loading_e98d66")}</AppText>
    </View>
  );
}
const styles = StyleSheet.create({
  state: { alignItems: "center", gap: spacing.md, padding: spacing.xl },
});
