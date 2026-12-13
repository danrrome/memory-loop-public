import { useState } from "react";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Choices } from "../../src/ui/Choices";
import { useMessages } from "../../src/product/i18n";
import { DeckPicker } from "../../src/notes/DeckPicker";
import { useStatistics } from "../../src/statistics/useStatistics";
import { StatCard, Metrics } from "../../src/statistics/StatCard";
import { periods, type Period } from "../../src/statistics/types";
import { ActivityCalendar } from "../../src/statistics/ActivityCalendar";
import { HistoryChart } from "../../src/statistics/HistoryChart";
import { CollectionChart } from "../../src/statistics/CollectionChart";
import { RetentionChart } from "../../src/statistics/RetentionChart";
import { RatingsChart } from "../../src/statistics/RatingsChart";
import { ForecastChart } from "../../src/statistics/ForecastChart";
import { MaterialCharts } from "../../src/statistics/MaterialCharts";
export default function Statistics() {
  const t = useMessages(),
    [period, setPeriod] = useState<Period>("30"),
    [deck, setDeck] = useState(""),
    [children, setChildren] = useState(true),
    remote = useStatistics({
      period,
      deck_id: deck,
      include_children: children,
    }),
    s = remote.data;
  return (
    <Screen
      title={t("statistics_ab703a")}
      description={t("consistency_collection_and_review_results_f718e4")}
    >
      <DeckPicker allowAll value={deck} onChange={setDeck} />
      {deck ? (
        <Choices
          label={t("scope_7cd7b9")}
          selected={[children ? "branch" : "deck"]}
          options={[
            { value: "branch", label: t("whole_branch_2f47b1") },
            { value: "deck", label: t("this_deck_only_d93d68") },
          ]}
          onChange={(v) => setChildren(v === "branch")}
        />
      ) : null}
      <Choices
        label={t("period_e4260e")}
        selected={[period]}
        options={periods.map((p) => ({
          value: p,
          label:
            p === "all" ? t("all_time_476c10") : p + " " + t("days_9a2ed8"),
        }))}
        onChange={(p) => setPeriod(p as Period)}
      />
      <AppButton
        secondary
        label={t("refresh_statistics_5d05b7")}
        loading={remote.busy}
        onPress={() => void remote.refresh()}
      />
      {remote.busy ? (
        <AppText muted>{t("loading_statistics_b182e7")}</AppText>
      ) : null}
      {remote.error ? (
        <AppText accessibilityLiveRegion="polite">
          {remote.error === "NOT_FOUND"
            ? t("this_deck_is_unavailable_select_another_scope_8ed364")
            : t("could_not_load_statistics_check_the_connection_and_02227d")}
        </AppText>
      ) : null}
      {s ? (
        <>
          <AppText muted variant="caption">
            {s.range.start} — {s.range.end} · {s.range.timeZone}
          </AppText>
          <AppText muted variant="caption">
            {s.scope.includesDeleted
              ? t("the_whole_collection_includes_answers_to_deleted_n_31d877")
              : t("history_follows_the_current_contents_of_this_scope_b2bc37")}
          </AppText>
          <StatCard
            title={t("today_6f7080")}
            description={s.range.today + " · " + s.range.timeZone}
            testID="stats-today"
          >
            <Metrics
              items={[
                {
                  label: t("answers_892496"),
                  value: s.today.answers,
                  testID: "today-answers",
                },
                { label: t("cards_36bcfa"), value: s.today.cards },
                { label: t("notes_6c2e6f"), value: s.today.notes },
                {
                  label: t("cards_started_5af0cb"),
                  value: s.today.introduced,
                },
              ]}
            />
          </StatCard>
          <StatCard title={t("selected_period_a85da7")}>
            <Metrics
              items={[
                {
                  label: t("answers_892496"),
                  value: s.summary.answers,
                  testID: "period-answers",
                },
                {
                  label: t("active_days_a1c097"),
                  value: s.summary.activeDays,
                },
              ]}
            />
            {s.summary.answers === 0 ? (
              <AppText muted>
                {t("no_answers_in_this_period_yet_collection_state_and_2144f4")}
              </AppText>
            ) : null}
          </StatCard>
          <ActivityCalendar
            key={s.range.start + ":" + s.range.timeZone + ":" + s.scope.deckId}
            days={s.daily}
          />
          <HistoryChart days={s.daily} />
          <CollectionChart collection={s.collection} />
          <RetentionChart recall={s.recall} />
          <RatingsChart ratings={s.ratings} />
          <ForecastChart forecast={s.forecast} />
          <MaterialCharts addedUnknown={s.addedUnknown} added={s.added} daily={s.daily} />
        </>
      ) : null}
    </Screen>
  );
}
