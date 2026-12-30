import { isPersonal } from "../../src/personal/edition";
import { useFrequencyLabel } from "../../src/product/DeckReviewFrequency";
import { StudyCounters } from "../../src/product/StudyCounters";
import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useDeckDetail } from "../../src/product/useDeckDetail";
import { useMessages, failureText } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { Choices } from "../../src/ui/Choices";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Panel } from "../../src/ui/Panel";
export default function DeckDetail() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    router = useRouter(),
    t = useMessages(),
    frequency = useFrequencyLabel();
  const [children, setChildren] = useState(true),
    remote = useDeckDetail(id, children),
    deck = remote.deck;
  return (
    <Screen compact title={deck?.path.replaceAll("::", " › ") || t("deck_10d836")} bottomInset>
      <Choices
        label={t("selected_scope_d182e1")}
        selected={[children ? "branch" : "deck"]}
        options={[
          { value: "branch", label: t("whole_branch_2f47b1") },
          { value: "deck", label: t("this_deck_only_d93d68") },
        ]}
        onChange={(v) => setChildren(v === "branch")}
      />
      {deck ? (
        <Panel>
          <StudyCounters counters={deck.counters} />
          <AppText muted>
            {t("new_per_day_3439d2")}: {deck.daily_new_limit}
          </AppText>
          {isPersonal ? <AppText muted>{t("deck_review_current", {value:frequency(deck.request_retention)})}</AppText> : null}
        </Panel>
      ) : null}
      <AppText muted variant="caption">
        {t("cards_available_now_after_daily_limits_and_sibling_3aed8e")}
      </AppText>
      {deck ? (
        <AppButton
          label={t("edit_deck_528d57")}
          onPress={() =>
            router.push({ pathname: "/decks/[id]/edit", params: { id } })
          }
        />
      ) : null}
      {deck ? (
        <AppButton
          secondary
          label={t("delete_deck_009e89")}
          onPress={() =>
            router.push({ pathname: "/decks/[id]/delete", params: { id } })
          }
        />
      ) : null}
      {deck ? (
        <AppButton
          secondary
          label={t(isPersonal ? "deck_review_settings" : "daily_limit_156317")}
          onPress={() =>
            router.push({ pathname: "/decks/[id]/limit", params: { id } })
          }
        />
      ) : null}
      {deck ? (
        <AppButton
          label={t("start_study_394c99")}
          onPress={() =>
            router.push({
              pathname: "/study",
              params: { deck_id: id, include_children: String(children) },
            })
          }
        />
      ) : null}
      {deck ? (
        <AppButton
          label={t("preview_cards_60079e")}
          onPress={() =>
            router.push({
              pathname: "/cards/preview",
              params: { deck_id: id, include_children: String(children) },
            })
          }
        />
      ) : null}
      {remote.error ? <AppText>{failureText(remote.error, t)}</AppText> : null}
      <AppButton
        secondary
        label={t("refresh_6c317d")}
        loading={remote.busy}
        onPress={() => void remote.refresh()}
      />
      <AppButton
        secondary
        label={t("back_to_decks_5cc611")}
        onPress={() => router.replace("/(tabs)/decks")}
      />
    </Screen>
  );
}
