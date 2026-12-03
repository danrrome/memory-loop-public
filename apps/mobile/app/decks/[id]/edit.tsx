import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useDeckDetail } from "../../../src/product/useDeckDetail";
import { useDecks } from "../../../src/product/DecksProvider";
import {
  composeDeckPath,
  eligibleParents,
  deckUrl,
  isDeck,
  type Deck,
} from "../../../src/product/decks";
import { useMutation } from "../../../src/product/useMutation";
import { ParentPicker } from "../../../src/product/ParentPicker";
import { useMessages, failureText } from "../../../src/product/i18n";
import { Screen } from "../../../src/ui/Screen";
import { FormField } from "../../../src/ui/FormField";
import { AppText } from "../../../src/ui/AppText";
import { AppButton } from "../../../src/ui/AppButton";
function Editor({ initial, reload }: { initial: Deck; reload: () => void }) {
  const decks = useDecks(),
    t = useMessages(),
    router = useRouter(),
    mutation = useMutation(isDeck);
  const parentPath = initial.path.split("::").slice(0, -1).join("::");
  const [name, setName] = useState(initial.path.split("::").at(-1)!),
    [parent, setParent] = useState(
      decks.items.find((d) => d.path.toLowerCase() === parentPath.toLowerCase())
        ?.id || "",
    );
  const parentDeck = decks.items.find((d) => d.id === parent),
    path = composeDeckPath(name, parentDeck?.path);
  const conflict = decks.items.some(
    (d) => d.id !== initial.id && d.path.toLowerCase() === path?.toLowerCase(),
  );
  const valid =
    !!path &&
    !conflict &&
    (!parent || !!parentDeck) &&
    decks.loaded &&
    !decks.error;
  async function save() {
    if (!mutation.uncertain && !valid) return;
    const d = await mutation.save("PATCH", deckUrl(initial.id), {
      expected_version: initial.version,
      path,
    });
    if (d) {
      void decks.refresh();
      router.replace({ pathname: "/decks/[id]", params: { id: d.id } });
    }
  }
  return (
    <>
      <FormField
        label={t("name_f5014e")}
        value={name}
        onChangeText={setName}
        maxLength={80}
        editable={!mutation.locked}
      />
      <ParentPicker
        items={eligibleParents(decks.items, initial)}
        selected={parent}
        onChange={setParent}
        disabled={mutation.locked}
      />
      <AppText muted>{path}</AppText>
      <AppText muted>
        {t("renaming_or_moving_keeps_child_decks_together_with_c5b354")}
      </AppText>
      {conflict ? (
        <AppText>{t("this_name_already_exists_here_de4276")}</AppText>
      ) : null}
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={t("save_945c93")}
        requiresConnection
        loading={mutation.busy}
        disabled={!mutation.uncertain && !valid}
        onPress={() => void save()}
      />
      <AppButton
        secondary
        label={t("reload_saved_deck_dd2939")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={reload}
      />
    </>
  );
}
export default function EditDeck() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useDeckDetail(id, true),
    decks = useDecks(),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("edit_deck_528d57")} bottomInset>
      {remote.deck && decks.loaded ? (
        <Editor
          initial={remote.deck}
          reload={() => {
            void remote.refresh();
            void decks.refresh();
          }}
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
      <AppButton
        secondary
        label={t("back_67e3d1")}
        onPress={() =>
          router.replace({ pathname: "/decks/[id]", params: { id } })
        }
      />
    </Screen>
  );
}
