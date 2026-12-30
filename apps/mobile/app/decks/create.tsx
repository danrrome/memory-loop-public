import { DailyLimitField } from "../../src/product/DailyLimitField";
import { TypingHints } from "../../src/product/TypingHints";
import { useState } from "react";
import { isPersonal } from "../../src/personal/edition";
import { DeckReviewFrequency } from "../../src/product/DeckReviewFrequency";
import { useRouter } from "expo-router";
import { useDecks } from "../../src/product/DecksProvider";
import {
  composeDeckPath,
  isDeck,
  parseDailyLimit,
} from "../../src/product/decks";
import { useMutation } from "../../src/product/useMutation";
import { ParentPicker } from "../../src/product/ParentPicker";
import { useMessages, failureText } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { FormField } from "../../src/ui/FormField";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
export default function CreateDeck() {
  const decks = useDecks(),
    router = useRouter(),
    t = useMessages(),
    mutation = useMutation(isDeck);
  const [hints,setHints]=useState<boolean | null>(null);
  const [retention, setRetention] = useState<number | null>(null);
  const [name, setName] = useState(""),
    [parent, setParent] = useState(""),
    [limit, setLimit] = useState("10");
  const parentDeck = decks.items.find((deck) => deck.id === parent);
  const path = composeDeckPath(name, parentDeck?.path);
  const valid =
    parseDailyLimit(limit) !== null &&
    !!path &&
    (!parent || !!parentDeck) &&
    decks.loaded &&
    !decks.error;
  async function create() {
    if (!mutation.uncertain && !valid) return;
    const result = await mutation.save("POST", "/decks", {
      path,
      ...(isPersonal ? {request_retention:retention,typing_hints:hints} : {}),
      daily_new_limit: parseDailyLimit(limit),
    });
    if (result) {
      void decks.refresh();
      router.replace({ pathname: "/decks/[id]", params: { id: result.id } });
    }
  }
  return (
    <Screen title={t("new_deck_f9ea50")} bottomInset>
      <FormField
        label={t("name_f5014e")}
        value={name}
        onChangeText={setName}
        maxLength={80}
        editable={!mutation.locked}
        hint={t("up_to_80_characters_choose_a_parent_to_nest_the_de_cedecd")}
      />
      <ParentPicker
        items={decks.items}
        selected={parent}
        onChange={setParent}
        disabled={mutation.locked || !decks.loaded}
      />
      <DailyLimitField
        value={limit}
        onChange={setLimit}
        disabled={mutation.locked}
      />
      {isPersonal && <TypingHints value={hints} onChange={setHints} disabled={mutation.locked}/>}
      {isPersonal ? <DeckReviewFrequency value={retention} onChange={setRetention} disabled={mutation.locked}/> : null}
      {path ? <AppText muted>{path}</AppText> : null}
      {decks.error ? (
        <AppButton
          secondary
          label={t("refresh_decks_34e3b7")}
          onPress={() => void decks.refresh()}
          loading={decks.loading}
        />
      ) : null}
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={t("create_966db2")}
        requiresConnection
        loading={mutation.busy}
        disabled={!mutation.uncertain && !valid}
        onPress={() => void create()}
      />
      <AppButton
        secondary
        label={t("back_to_decks_5cc611")}
        disabled={mutation.busy}
        onPress={() => router.replace("/(tabs)/decks")}
      />
    </Screen>
  );
}
