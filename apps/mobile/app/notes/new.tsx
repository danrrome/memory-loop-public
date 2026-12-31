import { isPersonal } from "../../src/personal/edition";
import { PersonalSuggestionPanel } from "../../src/personal/PersonalSuggestionPanel";
import { ScreenshotUpload, type Screenshot } from "../../src/notes/ScreenshotUpload";
import { useEffect, useState } from "react";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useJobs } from "../../src/jobs/useJobs";
import { isSuggestion, applySuggestion } from "../../src/notes/draft";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { useMessages, failureText } from "../../src/product/i18n";
import { useDecks } from "../../src/product/DecksProvider";
import { useMutation } from "../../src/product/useMutation";
import { DeckPicker } from "../../src/notes/DeckPicker";
import { NoteFields } from "../../src/notes/NoteFields";
import { SuggestionPanel } from "../../src/notes/SuggestionPanel";
import { emptyDraft, validDraft, createFields } from "../../src/notes/draft";
import { isNote } from "../../src/notes/types";
import { PersonalCreateCard } from "../../src/personal/PersonalCreateCard";

export default function NewNote() {
  const { job_id } = useLocalSearchParams<{ job_id?: string }>();
  const [manual, setManual] = useState<{ deckId: string; word: string } | null>(null);
  if (isPersonal && !job_id && !manual) {
    return <PersonalCreateCard manual={(deckId,word) => setManual({deckId,word})}/>;
  }
  return <ManualNewNote initial={manual}/>;
}

function ManualNewNote({ initial }: { initial: {deckId:string;word:string} | null }) {
  const { job_id } = useLocalSearchParams<{ job_id?: string }>(),
    job = useJobs(job_id, "", !!job_id).items[0];
  const t = useMessages(),
    router = useRouter(),
    decks = useDecks(),
    mutation = useMutation(isNote),
    [deck, setDeck] = useState(initial?.deckId || ""),
    [screenshot, setScreenshot] = useState<Screenshot|null>(null),
    [draft, setDraft] = useState<ReturnType<typeof emptyDraft>>(() => ({ ...emptyDraft(), word: initial?.word || "" })),
    [suggesting, setSuggesting] = useState(false),
    [reviewed, setReviewed] = useState<{id:string;draft:Record<string,string>} | null>(null);
  useEffect(() => {
    if (!job || job.kind !== "dictionary" || !isSuggestion(job.result)) return;
    const input = (
      job.result as unknown as {
        input?: { word?: string; sentence?: string; source?: string;asset_id?:string;asset_mime?:string };
      }
    ).input;
    if (draft.word.trim() && draft.word.trim() !== input?.word) return;
    const next = applySuggestion(
      { ...draft, word: job.result.fields.word || draft.word.trim() || input?.word || "" },
      { ...(job.result.fields as Record<string,string>), source: draft.source || input?.source || "" },
      Boolean(job.result.quality_review),
    );
    if (input?.asset_id && input.asset_mime) setScreenshot({id:input.asset_id,mime_type:input.asset_mime});
    setDraft(next);
    if (job.result.quality_review) setReviewed({id:job.id,draft:{...next}});
    if (job.deck_id) setDeck((v) => v || job.deck_id!);
  }, [job?.id, job?.status]);
  const locked = mutation.locked || suggesting,
    valid = validDraft(draft) && decks.items.some((d) => d.id === deck) && (!screenshot || isPersonal || !!reviewed);
  async function save() {
    if (!mutation.uncertain && !valid) return;
    const note = await mutation.save("POST", "/notes", {
      deck_id: deck,
      note_type: "english_context",
      fields: {...createFields(draft), ...(screenshot ? {image:`<img src="${screenshot.id}">`} : {})},
      ...(screenshot ? {media:[{id:screenshot.id,kind:"image",field:"image"}]} : {}),
      ...(reviewed && Object.keys(draft).every(key=>draft[key]===reviewed.draft[key]) ? {suggestion_job_id:reviewed.id} : {}),
    });
    if (note) {
      void decks.refresh();
      router.replace({ pathname: "/notes/[id]", params: { id: note.id } });
    }
  }
  return (
    <Screen title={t("add_word_788534")} bottomInset>
      {!isPersonal ? <AppButton secondary label={t("add_batch")} onPress={()=>router.push("/notes/batch")}/> : <AppText muted>{t("personal_manual_stage")}</AppText>}
      <AppText muted>
        {t("an_english_word_or_phrase_and_a_deck_are_required__466493")}
      </AppText>
      <DeckPicker value={deck} onChange={value => { setDeck(value); setReviewed(null); }} disabled={locked} />
      <NoteFields value={draft} onChange={setDraft} disabled={locked} />
      <ScreenshotUpload value={screenshot} onChange={value=>{setScreenshot(value);setReviewed(null);}} disabled={locked}/>
      {isPersonal ? <PersonalSuggestionPanel deckId={deck} asset={screenshot} draft={draft} onChange={setDraft}
        disabled={locked} onBusy={setSuggesting} onReviewed={(id,next) => setReviewed({id,draft:{...next}})}/> : <SuggestionPanel
        assetId={screenshot?.id}
        deckId={deck}
        draft={draft}
        onChange={setDraft}
        disabled={locked}
        onBusy={setSuggesting}
        onReviewed={(id, next)=>setReviewed({id,draft:{...next}})}
      />}
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={
          mutation.uncertain ? t("retry_save_5f573a") : t("create_note_827724")
        }
        requiresConnection
        loading={mutation.busy}
        disabled={suggesting || (!mutation.uncertain && !valid)}
        onPress={() => void save()}
      />
      <AppButton
        secondary
        label={t("back_to_cards_e1c6cc")}
        disabled={locked}
        onPress={() => router.replace("/(tabs)/library")}
      />
    </Screen>
  );
}
