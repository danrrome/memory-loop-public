import { colors } from "../ui/theme";
import { useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { useMutation } from "../product/useMutation";
import { useJobs } from "../jobs/useJobs";
import { isJob, terminal, type Job } from "../jobs/types";
import { isSuggestion, type Draft, applySuggestion } from "./draft";
import { fieldLabel } from "./fields";
import { useMessages, failureText } from "../product/i18n";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { Panel } from "../ui/Panel";
export function SuggestionPanel({
  deckId,
  assetId,
  draft,
  onChange,
  disabled,
  onBusy,
  onReviewed,
}: {
  deckId: string;
  assetId?: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onReviewed?: (jobId: string, draft: Draft) => void;
}) {
  const mutation = useMutation(isJob),
    [job, setJob] = useState<Job | null>(null),
    [applied, setApplied] = useState(false),
    remote = useJobs(job?.id, "", !!job),
    t = useMessages(),
    router = useRouter();
  const current = remote.items[0] || job,
    result = current?.result;
  useEffect(() => {
    onBusy(mutation.locked);
  }, [mutation.locked, onBusy]);
  async function request(mode: string) {
    const next = await mutation.save("POST", "/jobs", {
      kind: "dictionary",
      deck_id: deckId,
      word: draft.word.trim(),
      sentence: draft.sentence || "",
      source: draft.source || "",
      mode,
      ...(assetId && mode === "ai" ? {asset_id:assetId} : {}),
    });
    if (next) {
      setJob(next);
      setApplied(false);
    }
  }
  const pending = !!current && !terminal(current),
    suggestion = isSuggestion(result) ? result : null,
    input = result?.input as { word?: string; asset_id?:string } | undefined;
  return (
    <Panel>
      <AppText muted>
        {t("suggestions_run_in_the_background_review_the_resul_e1770e")}
      </AppText>
      <AppButton
        secondary
        label={
          mutation.uncertain
            ? t("retry_same_request_b503e5")
            : t("look_up_dictionary_f4aa9e")
        }
        requiresConnection
        loading={mutation.busy}
        disabled={
          !mutation.uncertain &&
          (disabled || pending || !!assetId || !deckId || !draft.word.trim())
        }
        onPress={() => void request("dictionary")}
      />
      {!mutation.uncertain ? (
        <AppButton
          secondary
          label={t("suggest_with_ai_61420c")}
          requiresConnection
          loading={mutation.busy}
          disabled={disabled || pending || !deckId || !draft.word.trim()}
          onPress={() => void request("ai")}
        />
      ) : null}
      {mutation.error ? (
        <AppText>
          {mutation.error === "RATE_LIMITED"
            ? t("suggestion_limit_reached_you_can_enter_text_manual_54e634")
            : failureText(mutation.error, t, mutation.uncertain)}
        </AppText>
      ) : null}
      {current ? (
        <AppButton
          secondary
          label={t("open_task_1b30ef")}
          onPress={() =>
            router.push({ pathname: "/jobs/[id]", params: { id: current.id } })
          }
        />
      ) : null}
      {pending ? <AppText>{t("preparing_suggestions_28082b")}</AppText> : null}
      {current?.status === "failed" ? (
        <AppText style={{color:colors.danger}}>
          {current.error_code === "CONTEXT_REQUIRED" ? t("screenshot_context_missing") : t("assistance_unavailable_841d58") + current.error_code}
        </AppText>
      ) : null}
      {remote.error ? (
        <AppButton
          secondary
          label={t("refresh_status_45e550")}
          onPress={remote.refresh}
        />
      ) : null}
      {suggestion?.status === "ready" && !applied ? (
        <>
          <AppText muted>{suggestion.sources.join(" · ")}</AppText>
          {Object.entries(suggestion.fields).map(([key, value]) => (
            <AppText key={key}>
              {fieldLabel(key, t)}: {value}
            </AppText>
          ))}
          <AppButton
            label={t(current?.result?.quality_review ? "apply_reviewed_analysis" : "fill_empty_fields_c481a2")}
            disabled={disabled || input?.word !== draft.word.trim() || input?.asset_id !== assetId}
            onPress={() => {
              const next = applySuggestion(draft, suggestion.fields, Boolean(current?.result?.quality_review));
              onChange(next);
              if (current?.result?.quality_review) onReviewed?.(current.id, next);
              setApplied(true);
            }}
          />
        </>
      ) : null}
    </Panel>
  );
}
