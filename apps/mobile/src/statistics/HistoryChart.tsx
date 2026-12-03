import { useMemo } from "react";
import { useMessages } from "../product/i18n";
import { colors } from "../ui/theme";
import { StatCard } from "./StatCard";
import { StackedBars } from "./StackedBars";
import { groupDays } from "./chart-data";
import type { DailyActivity } from "./types";
export function HistoryChart({ days }: { days: DailyActivity[] }) {
  const t = useMessages(),
    buckets = useMemo(
      () => groupDays(days, ["learning", "review", "relearning"]),
      [days],
    );
  return (
    <StatCard
      title={t("answer_history_b7cdac")}
      description={
        days.length > 24
          ? t("days_are_grouped_into_consecutive_ranges_totals_ar_2c506e")
          : t("each_bar_is_one_study_day_88ead6")
      }
    >
      <StackedBars
        testID="stats-history"
        buckets={buckets}
        alignEnd
        series={[
          {
            key: "learning",
            label: t("learning_03a411"),
            color: colors.learn,
          },
          {
            key: "review",
            label: t("review_c8da49"),
            color: colors.review,
          },
          {
            key: "relearning",
            label: t("relearning_ff6af0"),
            color: colors.danger,
          },
        ]}
        emptyText={t("no_answers_in_the_selected_period_yet_a1115d")}
      />
    </StatCard>
  );
}
