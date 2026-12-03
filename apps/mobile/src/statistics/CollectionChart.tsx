import { useMessages } from "../product/i18n";
import { colors } from "../ui/theme";
import { StatCard, Metrics } from "./StatCard";
import { Donut } from "./Donut";
import type { Statistics, CompositionKey } from "./types";
export function CollectionChart({
  collection,
}: {
  collection: Statistics["collection"];
}) {
  const t = useMessages(),
    names: Record<CompositionKey, string> = {
      new: t("new_33db87"),
      learning: t("learning_0987fb"),
      young: t("young_under_21_days_549a8a"),
      mature: t("mature_21_days_e3c23c"),
      relearning: t("relearning_da2205"),
    },
    palette = {
      new: colors.new,
      learning: colors.learn,
      young: "#b898fa",
      mature: colors.review,
      relearning: colors.danger,
    };
  return (
    <StatCard
      title={t("collection_now_f90eba")}
      description={t(
        "current_card_state_independent_of_the_selected_his_c889d3",
      )}
      testID="stats-collection"
    >
      <Donut
        testID="collection-ring"
        center={String(collection.cards)}
        caption={t("cards_b031c9")}
        segments={collection.composition.map((s) => ({
          ...s,
          label: names[s.key],
          color: palette[s.key],
        }))}
      />
      <Metrics
        items={[
          { label: t("notes_6c2e6f"), value: collection.notes },
          {
            label: t("notes_started_de0b8c"),
            value: collection.startedNotes,
          },
        ]}
      />
    </StatCard>
  );
}
