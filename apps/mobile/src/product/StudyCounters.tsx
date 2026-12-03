import { View } from "react-native";
import { AppText } from "../ui/AppText";
import { colors, radius, spacing } from "../ui/theme";
import { useMessages } from "./i18n";
import type { Counters } from "./decks";
export function StudyCounters({ counters }: { counters: Counters }) {
  const t = useMessages();
  const values = [
    { key: "new", label: t("new_33db87"), color: colors.new },
    { key: "learn", label: t("learn_8ca3fa"), color: colors.learn },
    { key: "due", label: t("due_28c990"), color: colors.review },
  ] as const;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
      {values.map(({ key, label, color }) => (
        <View
          key={key}
          accessible
          accessibilityLabel={`${label}: ${counters[key]}`}
          style={{
            flex: 1,
            minWidth: 68,
            padding: spacing.sm,
            borderRadius: radius.control,
            backgroundColor: colors.surfaceMuted,
            gap: 4,
          }}
        >
          <AppText
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            style={{ fontSize: 28, lineHeight: 36, fontWeight: "600", color }}
          >
            {t.number(counters[key])}
          </AppText>
          <AppText variant="caption" muted>
            {label}
          </AppText>
        </View>
      ))}
    </View>
  );
}
