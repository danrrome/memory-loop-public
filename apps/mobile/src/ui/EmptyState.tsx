import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, View } from "react-native";
import { Panel } from "./Panel";
import { AppText } from "./AppText";
import { colors, spacing } from "./theme";
export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <Panel>
      <View style={styles.content}>
        <Ionicons
          name="leaf-outline"
          size={34}
          color={colors.accent}
          accessible={false}
        />
        <AppText variant="heading" style={styles.center}>
          {title}
        </AppText>
        <AppText muted style={styles.center}>
          {description}
        </AppText>
      </View>
    </Panel>
  );
}
const styles = StyleSheet.create({
  content: {
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  center: { textAlign: "center" },
});
