import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useDeckDetail } from "../../../src/product/useDeckDetail";
import { useDecks } from "../../../src/product/DecksProvider";
import {
  deckUrl,
  isDeck,
  parseDailyLimit,
  type Deck,
} from "../../../src/product/decks";
import { DailyLimitField } from "../../../src/product/DailyLimitField";
import { useMutation } from "../../../src/product/useMutation";
import { useMessages, failureText } from "../../../src/product/i18n";
import { Screen } from "../../../src/ui/Screen";
import { AppText } from "../../../src/ui/AppText";
import { AppButton } from "../../../src/ui/AppButton";
function LimitEditor({ deck, reload }: { deck: Deck; reload: () => void }) {
  const [value, setValue] = useState(String(deck.daily_new_limit)),
    mutation = useMutation(isDeck),
    decks = useDecks(),
    t = useMessages(),
    router = useRouter();
  async function save() {
    const result = await mutation.save("PATCH", deckUrl(deck.id), {
      expected_version: deck.version,
      daily_new_limit: parseDailyLimit(value),
    });
    if (result) {
      void decks.refresh();
      router.replace({ pathname: "/decks/[id]", params: { id: deck.id } });
    }
  }
  return (
    <>
      <AppText variant="heading">{deck.path}</AppText>
      <DailyLimitField
        value={value}
        onChange={setValue}
        disabled={mutation.locked}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={t("save_945c93")}
        requiresConnection
        loading={mutation.busy}
        disabled={!mutation.uncertain && parseDailyLimit(value) === null}
        onPress={() => void save()}
      />
      <AppButton
        secondary
        label={t("reload_saved_limit_8be09b")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={reload}
      />
      <AppButton
        secondary
        label={t("back_67e3d1")}
        disabled={mutation.busy}
        onPress={() =>
          router.replace({ pathname: "/decks/[id]", params: { id: deck.id } })
        }
      />
    </>
  );
}
export default function DailyLimit() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useDeckDetail(id, false),
    t = useMessages();
  return (
    <Screen title={t("daily_limit_156317")} bottomInset>
      {remote.deck ? (
        <LimitEditor
          key={remote.deck.version}
          deck={remote.deck}
          reload={() => void remote.refresh()}
        />
      ) : null}
      {remote.error ? <AppText>{failureText(remote.error, t)}</AppText> : null}
      {!remote.deck ? (
        <AppButton
          secondary
          label={t("refresh_6c317d")}
          loading={remote.busy}
          onPress={() => void remote.refresh()}
        />
      ) : null}
    </Screen>
  );
}
