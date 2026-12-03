import { Pressable, View } from "react-native";
import { AppText } from "./AppText";
import { colors, radius, spacing } from "./theme";
export function Choices({
  label,
  options,
  selected,
  onChange,
  disabled = false,
  multiple = false,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  selected: string[];
  onChange: (value: string) => void;
  disabled?: boolean;
  multiple?: boolean;
}) {
  return (
    <View style={{ gap: spacing.sm }}>
      <AppText>{label}</AppText>
      <View style={{ gap: spacing.sm, flexDirection: "row", flexWrap: "wrap" }}>
        {options.map((option) => {
          const checked = selected.includes(option.value);
          return (
            <Pressable
              key={option.value}
              accessibilityRole={multiple ? "checkbox" : "radio"}
              accessibilityLabel={option.label}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => onChange(option.value)}
              style={{
                minHeight: 48,
                maxWidth: "100%",
                padding: 12,
                borderRadius: radius.control,
                borderWidth: 1,
                borderColor: checked ? colors.accent : colors.line,
                backgroundColor: checked ? colors.surfaceMuted : colors.surface,
              }}
            >
              <AppText
                style={{
                  color: checked ? colors.accent : colors.ink,
                  flexShrink: 1,
                }}
              >
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
