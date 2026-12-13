import { useMemo } from "react";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { StatCard } from "./StatCard";
import { StackedBars } from "./StackedBars";
import { groupDays } from "./chart-data";
import type { Statistics } from "./types";
export function MaterialCharts({
  added,
  daily,
  addedUnknown = 0,
}: {
  added: Statistics["added"];
  daily: Statistics["daily"];
  addedUnknown?: number;
}) {
  const t = useMessages(),
    notes = useMemo(() => groupDays(added, ["notes"]), [added]),
    started = useMemo(() => groupDays(daily, ["introduced"]), [daily]),
    noteTotal = added.reduce((sum, d) => sum + d.notes, 0),
    cardTotal = daily.reduce((sum, d) => sum + d.introduced, 0);
  return (
    <>
      <StatCard
        title={t("added_notes_6d749f")}
        description={t(
          "current_notes_by_creation_date_including_imported__52a9b5",
        )}
        testID="stats-added"
      >
        <AppText variant="title" testID="added-total">
          {noteTotal}
        </AppText>
        {addedUnknown > 0 ? <AppText muted>{t("personal_statistics_unknown_added", { count: addedUnknown })}</AppText> : null}
        <StackedBars
          testID="added-bars"
          alignEnd
          buckets={notes}
          series={[
            { key: "notes", label: t("notes_46a388"), color: "#b898fa" },
          ]}
          emptyText={t(
            "no_new_notes_in_this_scope_for_the_selected_period_b98c13",
          )}
        />
      </StatCard>
      <StatCard
        title={t("cards_started_f0a3aa")}
        description={t(
          "the_first_recorded_answer_to_each_card_a_note_can__53317e",
        )}
        testID="stats-introduced"
      >
        <AppText variant="title" testID="introduced-total">
          {cardTotal}
        </AppText>
        <StackedBars
          testID="introduced-bars"
          alignEnd
          buckets={started}
          series={[
            {
              key: "introduced",
              label: t("cards_30c92f"),
              color: colors.new,
            },
          ]}
          emptyText={t("no_cards_started_in_this_period_yet_1313be")}
        />
      </StatCard>
    </>
  );
}
