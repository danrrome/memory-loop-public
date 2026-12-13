import { ActivityIndicator, Image, StyleSheet } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "../ui/AppText";
import { colors, spacing } from "../ui/theme";

/** Automatic collection opening is a launch state, not another setup step.
 * The gate supplies a generic loading label, or actual recovery progress.
 * Folder selection and actionable errors are rendered by the setup screen. */
export function PersonalStartupScreen({ label }: { label: string }) {
  return (
    <SafeAreaView style={styles.page} accessibilityState={{ busy: true }}>
      <StatusBar style="light" />
      <Image source={require("../assets/brand.png")} style={styles.logo}
        accessibilityIgnoresInvertColors accessible={false} />
      <AppText style={styles.name}>Memory Loop</AppText>
      <ActivityIndicator color={colors.accent} accessibilityLabel={label} />
      <AppText muted variant="caption" accessibilityLiveRegion="polite">{label}</AppText>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, backgroundColor: colors.page, padding: spacing.xl },
  logo: { width: 80, height: 80 },
  name: { fontSize: 24, fontWeight: "600", marginBottom: spacing.md },
});
