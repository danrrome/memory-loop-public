import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useDeckDetail } from "../../../src/product/useDeckDetail";
import { useDecks } from "../../../src/product/DecksProvider";
import { deckUrl, type Deck } from "../../../src/product/decks";
import { useMutation } from "../../../src/product/useMutation";
import { useMessages, failureText } from "../../../src/product/i18n";
import { Screen } from "../../../src/ui/Screen";
import { Panel } from "../../../src/ui/Panel";
import { AppText } from "../../../src/ui/AppText";
import { AppButton } from "../../../src/ui/AppButton";
const isDeleted = (value: unknown): value is undefined => value === undefined;
function Confirmation({ deck, reload }: { deck: Deck; reload: () => void }) {
  const [target] = useState(deck),
    t = useMessages(),
    router = useRouter(),
    decks = useDecks(),
    mutation = useMutation(isDeleted);
  async function remove() {
    const result = await mutation.save(
      "DELETE",
      deckUrl(target.id) + "?expected_version=" + target.version,
    );
    if (result !== null) {
      void decks.refresh();
      router.replace("/(tabs)/decks");
    }
  }
  return (
    <>
      <Panel>
        <AppText variant="heading">{target.path}</AppText>
        <AppText>{t("delete_this_deck_0f0263")}</AppText>
        <AppText muted>
          {t("only_decks_without_notes_or_child_decks_can_be_del_828fc1")}
        </AppText>
      </Panel>
      {mutation.error ? (
        <AppText>
          {mutation.error === "CONFLICT"
            ? t("the_deck_contains_notes_or_child_decks_move_them_f_54edae")
            : failureText(mutation.error, t, mutation.uncertain)}
        </AppText>
      ) : null}
      <AppButton
        danger
        label={t("confirm_deletion_623aab")}
        requiresConnection
        loading={mutation.busy}
        onPress={() => void remove()}
      />
      <AppButton
        secondary
        label={t("refresh_deck_be4936")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={reload}
      />
      <AppButton
        secondary
        label={t("cancel_8b123d")}
        disabled={mutation.busy}
        onPress={() =>
          router.replace({ pathname: "/decks/[id]", params: { id: target.id } })
        }
      />
    </>
  );
}
export default function DeleteDeck() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useDeckDetail(id, false),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("delete_deck_c96bb7")} bottomInset>
      {remote.deck ? (
        <Confirmation
          key={remote.deck.version}
          deck={remote.deck}
          reload={() => void remote.refresh()}
        />
      ) : null}
      {remote.error ? <AppText>{failureText(remote.error, t)}</AppText> : null}
      {!remote.deck ? (
        <>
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
        </>
      ) : null}
    </Screen>
  );
}
