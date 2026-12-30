import { useEffect, useRef, useState } from "react";
import { Keyboard, Modal, Pressable, View, type TextInput } from "react-native";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { isPresentation } from "../cards/validate";
import type { CardPresentation } from "../cards/types";
import { editorDraft, type Draft } from "../notes/draft";
import { fieldLabel } from "../notes/fields";
import { isNote, notePath, type Note } from "../notes/types";
import { failureText, useMessages } from "../product/i18n";
import { useMutation } from "../product/useMutation";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { FormField } from "../ui/FormField";
import { Screen } from "../ui/Screen";
import { colors } from "../ui/theme";
import { editSections, studyChanges } from "./card-edit";
import type { StudyCard } from "./types";

// The modal keeps the question and the prepared next card mounted behind it.
// Fetch the note only on demand. Opening a study session does no editor work.
export function StudyEditor({ card, finish }: {
  card: StudyCard;
  finish: (updated?: CardPresentation | null) => void;
}) {
  const t = useMessages(), { api, profile } = useAuthSession(), owner = profile?.id;
  const [note, setNote] = useState<Note | null>(null);
  const [initial, setInitial] = useState<Draft>({});
  const [draft, setDraft] = useState<Draft>({});
  const [loadError, setLoadError] = useState(false), [retry, setRetry] = useState(0);
  const [more, setMore] = useState(false), [discard, setDiscard] = useState(false);
  const [focused, setFocused] = useState<TextInput | null>(null);
  // Screen needs the native input to measure its position above the keyboard.
  const inputs = useRef<Record<string, TextInput | null>>({});
  const mutation = useMutation(isPresentation);
  useEffect(() => {
    if (!api || !owner) { setLoadError(true); return; }
    const abort = new AbortController();
    setLoadError(false);
    void api.request(owner, notePath(card.note_id)+"?study_card_id="+card.id, isNote, undefined, { signal: abort.signal }).then(value => {
      if (abort.signal.aborted) return;
      const fields = editorDraft(value);
      setInitial(fields);
      setDraft(fields);
      setNote(value);
    }).catch(() => { if (!abort.signal.aborted) setLoadError(true); });
    return () => abort.abort();
  }, [api, owner, card.note_id, card.id, retry]);

  const section = editSections(card.presentation.note_type);
  const { changes, issue } = note ? studyChanges(note, initial, draft) : { changes: {}, issue: null };
  const dirty = Object.keys(changes).length > 0;
  const stale = mutation.error === "STALE_VERSION" || mutation.error === "NOT_FOUND" ||
    (!!note && (note.id !== card.note_id || note.version !== card.note_version || note.note_type !== card.presentation.note_type));
  const message = mutation.uncertain ? t("study_edit_retry") : stale ? t("study_edit_stale")
    : dirty && issue ? t(issue) : failureText(mutation.error, t);

  function cancel() {
    if (mutation.busy) return;
    Keyboard.dismiss();
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else finish(stale ? null : undefined);
  }
  async function save() {
    if (!note || mutation.busy || (!mutation.uncertain && (!dirty || issue || stale))) return;
    Keyboard.dismiss();
    // useMutation remembers the original key and payload on an uncertain
    // write. A retry returns the recorded result without a second update.
    const updated = await mutation.save("PATCH", notePath(note.id), {
      expected_version: note.version, study_card_id: card.id,
      expected_card_version: card.version, fields: changes,
    });
    if (updated) finish(updated);
  }

  const tabs = note ? (
    <View style={{ flexDirection: "row", gap: 4, marginHorizontal: 12, marginTop: 10,
      backgroundColor: colors.surface, borderRadius: 12, padding: 4 }}>
      {[false, true].map(extra => {
        const selected = more === extra;
        return <Pressable key={String(extra)} accessibilityRole="tab" accessibilityState={{ selected }}
          disabled={mutation.locked || discard}
          onPress={() => { Keyboard.dismiss(); setMore(extra); }}
          style={{ flex: 1, minHeight: 42, alignItems: "center", justifyContent: "center", borderRadius: 9,
            backgroundColor: selected ? colors.surfaceMuted : "transparent" }}>
          <AppText variant="caption" style={{ color: selected ? colors.accent : colors.muted,
            fontWeight: "600", textAlign: "center" }}>
            {t(extra ? "study_edit_more" : "study_edit_main")}
          </AppText>
        </Pressable>;
      })}
    </View>
  ) : null;

  // Keep Save in reach while scrolling through long imported examples.
  const footer = <View style={{ gap: 8 }}>
    {discard ? <>
      <AppText accessibilityRole="alert">{t(mutation.uncertain ? "study_edit_leave_unknown" : "study_edit_discard")}</AppText>
      <AppButton label={t("study_edit_keep")} onPress={() => setDiscard(false)} />
      <AppButton secondary label={t(mutation.uncertain ? "back_67e3d1" : "discard_edits_fbf292")}
        onPress={() => finish(stale || mutation.uncertain ? null : undefined)} />
    </> : <>
      {message ? <AppText accessibilityRole="alert" variant="caption" style={{ color: colors.danger }}>{message}</AppText> : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <AppButton secondary label={t("cancel_8b123d")} disabled={mutation.busy} onPress={cancel} />
        </View>
        {note && (!stale || mutation.uncertain) ? <View style={{ flex: 1.2 }}>
          <AppButton label={t(mutation.uncertain ? "retry_save_5f573a" : "save_945c93")}
            loading={mutation.busy} disabled={!mutation.uncertain && (!dirty || !!issue || mutation.locked)}
            onPress={() => void save()} />
        </View> : null}
      </View>
    </>}
  </View>;
  return <Modal visible animationType="slide" onRequestClose={cancel}>
    <Screen compact bottomInset keyboardAware keyboardTarget={focused} title={t("study_edit")}
      belowHeader={tabs} footer={footer} scrollResetKey={more ? "more" : "main"}>
      {note ? <>
        {(more ? section.more : section.main).map(key => {
          const title = key === "word" || key === "Expression";
          const multiline = !title && !["transcription","ExpressionReading","source"].includes(key);
          return <FormField key={key} label={fieldLabel(key, t)}
            value={draft[key] || ""} editable={!mutation.locked && !discard && !stale}
            onChangeText={value => setDraft(previous => ({ ...previous, [key]: value }))}
            maxLength={title ? 200 : 16384} multiline={multiline}
            style={multiline ? { minHeight: 76, textAlignVertical: "top" } : undefined}
            autoCorrect={false} autoCapitalize="none"
            inputRef={input => { inputs.current[key] = input; }}
            onFocus={() => setFocused(inputs.current[key])} onBlur={() => setFocused(null)} />;
        })}
        {!more ? <AppText muted variant="caption">{t("study_edit_shared")}</AppText> : null}
      </> : loadError ? <>
        <AppText accessibilityRole="alert">{t("could_not_load_the_note_7f2dfe")}</AppText>
        <AppButton secondary label={t("refresh_6c317d")} onPress={() => setRetry(value => value + 1)} />
      </> : <AppText muted>{t("loading_e98d66")}</AppText>}
    </Screen>
  </Modal>;
}
