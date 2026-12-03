import { useMemo } from "react";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { StatCard, Metrics } from "./StatCard";
import { StackedBars } from "./StackedBars";
import { groupDays } from "./chart-data";
import type { Statistics } from "./types";
export function ForecastChart({
  forecast,
}: {
  forecast: Statistics["forecast"];
}) {
  const t = useMessages(),
    buckets = useMemo(
      () => groupDays(forecast.days, ["cards"], 30),
      [forecast.days],
    );
  return (
    <StatCard
      title={t("upcoming_reviews_466b25")}
      description={t(
        "currently_scheduled_dates_for_30_days_new_cards_ar_6578f4",
      )}
      testID="stats-forecast"
    >
      <Metrics
        items={[
          {
            label: t("overdue_cards_ae4141"),
            value: forecast.overdue,
            testID: "forecast-overdue",
          },
          {
            label: t("scheduled_today_4fa8e6"),
            value: forecast.today,
          },
        ]}
      />
      <AppText muted variant="caption">
        {t("already_due_966b00")}: {forecast.dueNow} ·{" "}
        {t("beyond_30_days_31a5c6")}: {forecast.beyond}
      </AppText>
      <StackedBars
        testID="forecast-bars"
        buckets={buckets}
        series={[
          { key: "cards", label: t("cards_30c92f"), color: colors.accent },
        ]}
        emptyText={t("no_cards_currently_scheduled_in_the_next_30_days_b4a62c")}
      />
    </StatCard>
  );
}
