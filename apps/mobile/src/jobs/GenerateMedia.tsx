import { GenerationBudget } from "./GenerationBudget";
import { useState } from "react";
import { FormField } from "../ui/FormField";
import { useDecks } from "../product/DecksProvider";
import { useRouter } from "expo-router";
import { useMutation } from "../product/useMutation";
import { isJob } from "./types";
import type { Note } from "../notes/types";
import { useMessages } from "../product/i18n";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { Panel } from "../ui/Panel";
export function GenerateMedia({ note }: { note: Note }) {
  const [style, setStyle] = useState(note.image_style || ""),
    decks = useDecks(),
    mutation = useMutation(isJob),
    t = useMessages(),
    router = useRouter();
  if (note.note_type !== "english_context") return null;
  async function start(kind: string) {
    const job = await mutation.save("POST", "/jobs", {
      kind,
      note_id: note.id,
      expected_version: note.version,
      ...(kind === "image" ? { style, replace:!!note.fields.image || note.media.some(m=>m.kind === "image") } : {}),
    });
    if (job) router.push({ pathname: "/jobs/[id]", params: { id: job.id } });
  }
  // Movies retain their own captured frames. Missing art is not permission
  // to substitute an invented film scene. Other decks opt in explicitly.
  const movie = decks.items.some(d => d.id === note.deck_id && /(?:^|::)movies(?:$|::)/i.test(d.path));
  return (
    <Panel>
      <GenerationBudget/>
      <AppText muted>
        {t("ai_can_add_missing_speech_or_an_illustration_the_w_23fcd7")}
      </AppText>
      {!movie ? <FormField label={t("image_style")} value={style} onChangeText={setStyle} maxLength={4000} multiline editable={!mutation.locked} /> : null}
      {(["audio", "image"] as const).filter(kind => kind !== "image" || !movie).map((kind) => (
        <AppButton
          key={kind}
          secondary
          label={
            mutation.uncertain
              ? t("retry_same_request_b503e5")
              : kind === "audio"
                ? t("add_ai_speech_453c0e")
                : t(note.fields.image || note.media.some(m=>m.kind === "image") ? "regenerate_image" : "add_ai_illustration_f0806e")
          }
          requiresConnection
          loading={mutation.busy}
          disabled={
            !mutation.uncertain &&
            (kind === "audio" && (!!note.fields[kind] || note.media.some((m) => m.kind === kind)))
          }
          onPress={() => void start(kind)}
        />
      ))}
      {mutation.error ? (
        <AppText>
          {t("could_not_create_the_task_refresh_the_note_or_retr_b4910e")}
        </AppText>
      ) : null}
    </Panel>
  );
}
