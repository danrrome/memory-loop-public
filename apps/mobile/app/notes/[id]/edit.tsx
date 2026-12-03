import { useMemo, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useNote } from "../../../src/notes/useNote";
import { useMutation } from "../../../src/product/useMutation";
import { useMessages, failureText } from "../../../src/product/i18n";
import { isNote, notePath, type Note } from "../../../src/notes/types";
import {
  editableKeys,
  editorDraft,
  editedFields,
} from "../../../src/notes/draft";
import { NoteFields } from "../../../src/notes/NoteFields";
import { Screen } from "../../../src/ui/Screen";
import { AppText } from "../../../src/ui/AppText";
import { AppButton } from "../../../src/ui/AppButton";
function Editor({ initial, reload }: { initial: Note; reload: () => void }) {
  const t = useMessages(),
    router = useRouter(),
    mutation = useMutation(isNote),
    baseline = useMemo(() => editorDraft(initial), [initial]),
    [draft, setDraft] = useState(() => editorDraft(initial)),
    keys = editableKeys(initial.note_type),
    changes = editedFields(baseline, draft, keys);
  const word =
      draft[initial.note_type === "japanese_kiku" ? "Expression" : "word"] ||
      "",
    valid =
      !!word.trim() &&
      Object.keys(changes).length > 0 &&
      Object.values(changes).every((v) => v.length <= 16384),
    stale = mutation.error === "STALE_VERSION";
  async function save() {
    if (!mutation.uncertain && (!valid || stale)) return;
    const result = await mutation.save("PATCH", notePath(initial.id), {
      expected_version: initial.version,
      fields: changes,
    });
    if (result)
      router.replace({ pathname: "/notes/[id]", params: { id: initial.id } });
  }
  return (
    <>
      <AppText muted>
        {t("editing_content_preserves_the_schedule_of_all_rela_79c15a")}
      </AppText>
      <NoteFields
        keys={keys}
        value={draft}
        onChange={setDraft}
        disabled={mutation.locked}
      />
      {mutation.error ? (
        <AppText>
          {mutation.error === "NOT_FOUND"
            ? t("this_note_was_deleted_or_is_unavailable_94d0bf")
            : failureText(mutation.error, t, mutation.uncertain)}
        </AppText>
      ) : null}
      <AppButton
        label={
          mutation.uncertain ? t("retry_save_5f573a") : t("save_changes_ea68f2")
        }
        requiresConnection
        loading={mutation.busy}
        disabled={!mutation.uncertain && (!valid || stale)}
        onPress={() => void save()}
      />
      <AppButton
        secondary
        label={t("reload_saved_version_discard_my_edits_b7d717")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={reload}
      />
      <AppButton
        secondary
        label={t("discard_edits_fbf292")}
        disabled={mutation.busy || mutation.uncertain}
        onPress={() =>
          router.replace({
            pathname: "/notes/[id]",
            params: { id: initial.id },
          })
        }
      />
    </>
  );
}
export default function EditNote() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useNote(id),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("edit_note_ca5bc8")} bottomInset>
      {remote.note ? (
        <Editor
          key={remote.note.id + ":" + remote.note.version}
          initial={remote.note}
          reload={() => void remote.refresh()}
        />
      ) : (
        <>
          <AppText>
            {remote.error === "NOT_FOUND"
              ? t("this_note_is_unavailable_3bc8ba")
              : remote.error
                ? t("could_not_load_the_note_7f2dfe")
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
