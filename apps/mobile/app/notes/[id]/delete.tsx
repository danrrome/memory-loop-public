import { useLocalSearchParams, useRouter } from "expo-router";
import { useNote } from "../../../src/notes/useNote";
import { useDecks } from "../../../src/product/DecksProvider";
import { useMutation } from "../../../src/product/useMutation";
import { useMessages, failureText } from "../../../src/product/i18n";
import { notePath, type Note } from "../../../src/notes/types";
import { Screen } from "../../../src/ui/Screen";
import { AppText } from "../../../src/ui/AppText";
import { AppButton } from "../../../src/ui/AppButton";
import { Panel } from "../../../src/ui/Panel";
const isDeleted = (v: unknown): v is undefined => v === undefined;
function Confirmation({
  note,
  count,
  reload,
}: {
  note: Note;
  count: number;
  reload: () => void;
}) {
  const t = useMessages(),
    router = useRouter(),
    decks = useDecks(),
    mutation = useMutation(isDeleted),
    stale = mutation.error === "STALE_VERSION";
  async function remove() {
    if (stale) return;
    const result = await mutation.save(
      "DELETE",
      notePath(note.id) + "?expected_version=" + note.version,
    );
    if (result !== null) {
      void decks.refresh();
      router.replace("/(tabs)/library");
    }
  }
  return (
    <>
      <Panel>
        <AppText variant="heading">
          {note.display_fields?.word ||
            note.display_fields?.Expression ||
            note.fields.word ||
            note.fields.Expression}
        </AppText>
        <AppText>
          {t("this_deletes_the_note_and_its_related_cards_330723")}: {count}.
        </AppText>
        <AppText muted>
          {t("overall_statistics_of_past_study_remain_this_scree_175918")}
        </AppText>
      </Panel>
      {mutation.error ? (
        <AppText>
          {mutation.error === "NOT_FOUND"
            ? t("the_note_is_already_unavailable_808110")
            : failureText(mutation.error, t, mutation.uncertain)}
        </AppText>
      ) : null}
      <AppButton
        danger
        label={
          mutation.uncertain
            ? t("retry_deletion_c5cf51")
            : t("confirm_note_deletion_da1fdd")
        }
        requiresConnection
        loading={mutation.busy}
        disabled={stale}
        onPress={() => void remove()}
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
export default function DeleteNote() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useNote(id),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("delete_note_b95910")} bottomInset>
      {remote.note ? (
        <Confirmation
          key={remote.note.version}
          note={remote.note}
          count={remote.cards.length}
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
