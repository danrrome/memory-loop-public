import { View } from "react-native";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { StatCard } from "./StatCard";
import { Donut } from "./Donut";
import type { Statistics } from "./types";
export function RetentionChart({ recall }: { recall: Statistics["recall"] }) {
  const t = useMessages(),
    format = (v: number | null) =>
      v === null
        ? "—"
        : new Intl.NumberFormat(t("en_us_898c4d"), {
            maximumFractionDigits: 1,
          }).format(v) + "%";
  return (
    <StatCard
      title={t("retention_e37f93")}
      description={t(
        "the_first_eligible_delayed_answer_per_card_and_stu_91ecf5",
      )}
      testID="stats-retention"
    >
      <Donut
        testID="retention-ring"
        center={format(recall.percent)}
        caption={t("successful_c0ac6b")}
        segments={[
          {
            key: "passed",
            label: t("recalled_7c62fe"),
            count: recall.passed,
            color: colors.review,
          },
          {
            key: "failed",
            label: t("forgot_101ca5"),
            count: recall.failed,
            color: colors.danger,
          },
        ]}
      />
      <AppText testID="recall-sample">
        {t("sample_size_9c2780")}: {recall.total}
      </AppText>
      {recall.total === 0 ? (
        <AppText muted>
          {t("no_eligible_answers_yet_the_percentage_is_unknown_b96fa9")}
        </AppText>
      ) : null}
      {(["young", "mature", "unknown"] as const).map((key) => (
        <View
          key={key}
          style={{
            padding: 12,
            borderRadius: 12,
            gap: 4,
            backgroundColor: colors.surfaceMuted,
          }}
        >
          <AppText variant="caption">
            {key === "young"
              ? t("young_c5209d")
              : key === "mature"
                ? t("mature_18904d")
                : t("previous_interval_unknown_730442")}
          </AppText>
          <AppText>
            {format(recall[key].percent)} · {recall[key].passed}/
            {recall[key].total}
          </AppText>
        </View>
      ))}
    </StatCard>
  );
}
