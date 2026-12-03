import { PrivateImage } from "../../src/cards/PrivateImage";
import { PrivateAudio } from "../../src/cards/PrivateAudio";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useJobs } from "../../src/jobs/useJobs";
import { isJob, terminal } from "../../src/jobs/types";
import { JobSummary } from "../../src/jobs/JobSummary";
import { useMutation } from "../../src/product/useMutation";
import { useMessages } from "../../src/product/i18n";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Screen } from "../../src/ui/Screen";
export default function JobDetail() {
  const { id } = useLocalSearchParams<{ id: string }>(),
    remote = useJobs(id),
    job = remote.items[0],
    cancel = useMutation(isJob),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("task_e7fd92")} bottomInset>
      {job ? (
        <>
          <JobSummary job={job} />
          {job.status === "succeeded" && typeof job.result?.asset_id === "string" && /^[0-9a-f-]{36}$/.test(job.result.asset_id) ? (
            job.kind === "image" ? <PrivateImage asset={{type:"image",asset_id:job.result.asset_id,mime_type:"image/png",ai_generated:true}}/> :
            job.kind === "audio" ? <PrivateAudio asset={{type:"audio",asset_id:job.result.asset_id,mime_type:"audio/mpeg",ai_generated:true}}/> : null
          ) : null}
          {job.status === "succeeded" &&
          job.kind === "dictionary" &&
          !job.note_id ? (
            <AppButton
              label={t("create_note_from_result_d7a7a1")}
              onPress={() =>
                router.push({
                  pathname: "/notes/new",
                  params: { job_id: job.id },
                })
              }
            />
          ) : null}
          {job.status === "succeeded" && job.note_id ? (
            <AppButton
              label={t("open_note_c194c8")}
              onPress={() =>
                router.push({
                  pathname: "/notes/[id]",
                  params: { id: job.note_id! },
                })
              }
            />
          ) : null}
          {job.result && job.kind === "import" ? (
            <AppText>
              {t("notes_added_2142a5") +
                String(job.result.imported || 0) +
                t("existing_notes_skipped_d672ec") +
                String(job.result.skipped || 0)}
            </AppText>
          ) : null}
          {job.kind === "export" && job.status === "succeeded" ? (
            <AppButton
              label={t("download_export_cb1934")}
              onPress={() => router.push("/settings/data")}
            />
          ) : null}
          {!terminal(job) ? (
            <>
              <AppButton
                secondary
                label={t("cancel_task_4327ee")}
                disabled={job.cancel_requested}
                requiresConnection
                loading={cancel.busy}
                onPress={() =>
                  void cancel
                    .save("DELETE", "/jobs/" + job.id)
                    .then(remote.refresh)
                }
              />
              <AppText muted>
                {t("cancellation_stops_saving_the_result_a_request_alr_2fbfb3")}
              </AppText>
            </>
          ) : null}
        </>
      ) : null}
      {remote.error || cancel.error ? (
        <AppText>{t("the_operation_failed_refresh_the_status_96e323")}</AppText>
      ) : null}
      <AppButton
        secondary
        label={t("refresh_6c317d")}
        loading={remote.busy}
        onPress={remote.refresh}
      />
      <AppButton
        secondary
        label={t("all_tasks_dc1cc8")}
        onPress={() => router.replace("/jobs")}
      />
    </Screen>
  );
}
