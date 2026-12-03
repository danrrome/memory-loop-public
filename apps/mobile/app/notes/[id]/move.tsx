import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useNote } from "../../../src/notes/useNote";
import { useDecks } from "../../../src/product/DecksProvider";
import { useMutation } from "../../../src/product/useMutation";
import { useMessages, failureText } from "../../../src/product/i18n";
import { isNote, notePath, type Note } from "../../../src/notes/types";
import { DeckPicker } from "../../../src/notes/DeckPicker";
import { Screen } from "../../../src/ui/Screen";
import { AppText } from "../../../src/ui/AppText";
import { AppButton } from "../../../src/ui/AppButton";
function Move({ note, reload }: { note: Note; reload: () => void }) {
  const t = useMessages(),
    router = useRouter(),
    decks = useDecks(),
    mutation = useMutation(isNote),
    [target, setTarget] = useState(note.deck_id),
    valid =
      decks.loaded &&
      !decks.error &&
      target !== note.deck_id &&
      decks.items.some((d) => d.id === target),
    stale = mutation.error === "STALE_VERSION";
  async function save() {
    if (!mutation.uncertain && (!valid || stale)) return;
    const moved = await mutation.save("PATCH", notePath(note.id), {
      expected_version: note.version,
      deck_id: target,
    });
    if (moved) {
      void decks.refresh();
      router.replace({ pathname: "/notes/[id]", params: { id: note.id } });
    }
  }
  return (
    <>
      <AppText variant="heading">
        {note.display_fields?.word ||
          note.display_fields?.Expression ||
          note.fields.word ||
          note.fields.Expression}
      </AppText>
      <AppText>
        {t("the_note_and_all_its_cards_move_together_their_sch_e2f4c4")}
      </AppText>
      <DeckPicker
        value={target}
        onChange={setTarget}
        disabled={mutation.locked}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={
          mutation.uncertain ? t("retry_move_268f3d") : t("move_note_14e8e0")
        }
        requiresConnection
        loading={mutation.busy}
        disabled={!mutation.uncertain && (!valid || stale)}
        onPress={() => void save()}
      />
      <AppButton
        secondary
        label={t("reload_note_2981d6")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={reload}
      />
      <AppButton
        secondary
        label={t("cancel_8b123d")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={() =>
          router.replace({ pathname: "/notes/[id]", params: { id: note.id } })
        }
      />
    </>
  );
}
export default function MoveNote() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useNote(id),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("move_note_ff4cd2")} bottomInset>
      {remote.note ? (
        <Move
          key={remote.note.version}
          note={remote.note}
          reload={() => void remote.refresh()}
        />
      ) : (
        <>
          <AppText>
            {remote.error
              ? t("this_note_is_unavailable_3bc8ba")
              : t("loading_e98d66")}
          </AppText>
          <AppButton
            secondary
            label={t("refresh_6c317d")}
            loading={remote.busy}
            onPress={() => void remote.refresh()}
          />
          <AppButton
            secondary
            label={t("back_to_cards_e1c6cc")}
            onPress={() => router.replace("/(tabs)/library")}
          />
        </>
      )}
    </Screen>
  );
}
