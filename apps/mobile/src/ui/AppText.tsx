import { Text, type TextProps } from "react-native";
import { colors, typography } from "./theme";
import { useFontFamily } from "./AppFonts";

type Props = TextProps & { variant?: keyof typeof typography; muted?: boolean };
export function AppText({
  variant = "body",
  muted = false,
  style,
  ...props
}: Props) {
  const fontFamily = useFontFamily(typography[variant].fontWeight);
  return (
    <Text
      {...props}
      style={[
        typography[variant],
        { fontFamily, color: muted ? colors.muted : colors.ink },
        style,
      ]}
    />
  );
}
