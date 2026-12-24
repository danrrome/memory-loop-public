import { useId, type Ref } from "react";
import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { AppText } from "./AppText";
import { useFontFamily } from "./AppFonts";
import { colors, radius, spacing } from "./theme";

type Props = TextInputProps & { label: string; error?: string; hint?: string; inputRef?: Ref<TextInput> };
export function FormField({ label, error, hint, style, inputRef, ...props }: Props) {
  const id = useId();
  const fontFamily = useFontFamily("400");
  return (
    <View style={styles.field}>
      <AppText nativeID={id} variant="caption">
        {label}
      </AppText>
      <TextInput
        ref={inputRef}
        {...props}
        accessibilityLabel={label}
        accessibilityLabelledBy={id}
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        style={[
          styles.input,
          { fontFamily },
          error && { borderColor: colors.danger },
          style,
        ]}
      />
      {error || hint ? (
        <AppText
          variant="caption"
          accessibilityLiveRegion={error ? "polite" : "none"}
          style={{ color: error ? colors.danger : colors.muted }}
        >
          {error || hint}
        </AppText>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  input: {
    minHeight: 48,
    padding: 14,
    color: colors.ink,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.control,
    borderColor: colors.line,
    borderWidth: 1,
    fontSize: 16,
  },
});
