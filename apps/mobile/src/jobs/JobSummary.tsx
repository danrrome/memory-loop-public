import { AppText } from "../ui/AppText";
import { useMessages } from "../product/i18n";
import type { Job } from "./types";
export function JobSummary({ job }: { job: Job }) {
  const t = useMessages();
  const kinds: Record<string, string> = {
    import: t("anki_import_27b874"),
    dictionary: t("word_meaning_c86cc9"),
    audio: t("speech_cc4d8d"),
    image: t("illustration_87700c"),
    export: t("export_3a6735"),
  };
  const states: Record<string, string> = {
    queued: t("queued_bc482e"),
    running: t("running_a75d1a"),
    succeeded: t("completed_3d45d4"),
    failed: t("failed_517bed"),
    cancelled: t("cancelled_f00bc9"),
  };
  return (
    <>
      <AppText variant="heading">{kinds[job.kind]}</AppText>
      <AppText>
        {states[job.status]}
        {job.status === "running"
          ? " · " + Math.round(job.progress * 100) + "%"
          : ""}
      </AppText>
      <AppText muted>{t.dateTime(job.created_at)}</AppText>
      {job.cancel_requested && job.status === "running" ? (
        <AppText>{t("stopping_9da3ba")}</AppText>
      ) : null}
      {job.error_code ? (
        <AppText>
          {job.error_code === "OUTCOME_UNKNOWN"
            ? t("the_service_connection_was_lost_the_request_may_ha_63f39c")
            : t("could_not_finish_the_task_code_2cc782") + job.error_code}
        </AppText>
      ) : null}
    </>
  );
}
