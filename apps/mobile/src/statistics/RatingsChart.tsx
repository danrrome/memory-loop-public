import { View } from "react-native";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { StatCard } from "./StatCard";
import type { Statistics } from "./types";
export function RatingsChart({ ratings }: { ratings: Statistics["ratings"] }) {
  const t = useMessages(),
    names = {
      1: t("again_cdb264"),
      2: t("hard_historical_132e49"),
      3: t("good_25f2d4"),
      4: t("easy_eaefcd"),
    },
    palette = {
      1: colors.danger,
      2: colors.learn,
      3: colors.new,
      4: colors.review,
    },
    total = ratings.reduce((sum, r) => sum + r.count, 0);
  return (
    <StatCard
      title={t("ratings_4b46a8")}
      description={t(
        "all_answers_in_the_selected_period_including_repea_9c21aa",
      )}
      testID="stats-ratings"
    >
      {ratings.map((r) => (
        <View key={r.rating} style={{ gap: 8 }}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <AppText variant="caption" style={{ flex: 1 }}>
              {names[r.rating]}
            </AppText>
            <AppText variant="caption">
              {r.count} ·{" "}
              {new Intl.NumberFormat(t("en_us_898c4d"), {
                maximumFractionDigits: 1,
              }).format(r.percent)}
              %
            </AppText>
          </View>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={names[r.rating] + ": " + r.count}
            accessibilityValue={{ min: 0, max: 100, now: r.percent }}
            style={{
              height: 12,
              borderRadius: 6,
              backgroundColor: colors.surfaceMuted,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                width: `${r.percent}%`,
                height: 12,
                borderRadius: 6,
                backgroundColor: palette[r.rating],
              }}
            />
          </View>
        </View>
      ))}
      {total === 0 ? (
        <AppText muted>{t("no_ratings_in_this_period_yet_1788a3")}</AppText>
      ) : null}
    </StatCard>
  );
}
