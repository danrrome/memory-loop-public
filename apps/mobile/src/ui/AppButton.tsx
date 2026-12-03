import { useAuthSession } from "../auth/AuthSessionProvider";
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import { AppText } from "./AppText";
import { colors, radius, spacing } from "./theme";

type Props = {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  requiresConnection?: boolean;
  secondary?: boolean;
  danger?: boolean;
  testID?: string;
  compact?: boolean;
};
export function AppButton({
  label,
  onPress,
  loading = false,
  disabled = false,
  requiresConnection = false,
  secondary = false,
  danger = false,
  testID,
  compact = false,
}: Props) {
  const auth = useAuthSession();
  const unavailable =
    disabled || loading || (requiresConnection && auth.status !== "signed-in");
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: unavailable, busy: loading }}
      disabled={unavailable}
      onPress={onPress}
      hitSlop={compact ? 4 : undefined}
      android_ripple={{ color: "rgba(116,184,255,0.25)" }}
      style={({ pressed }) => [
        styles.button,
        danger && { backgroundColor: colors.danger },
        secondary && styles.secondary,
        compact && styles.compact,
        pressed && { opacity: 0.8 },
        unavailable && { opacity: 0.5 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={secondary ? colors.accent : colors.page} />
      ) : null}
      <AppText
        numberOfLines={compact ? 1 : undefined}
        style={{
          color: secondary ? colors.accent : colors.page,
          fontWeight: "600",
          flexShrink: 1,
          textAlign: "center",
          ...(compact ? { fontSize: 13, lineHeight: 20 } : {}),
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: spacing.sm,
  },
  secondary: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.line,
    borderWidth: 1,
  },
  compact: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 9, borderRadius: 10 },
});
