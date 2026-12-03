import { useMessages } from "../product/i18n";
import { useState } from "react";
import { useRouter } from "expo-router";
import { ScreenshotUpload, type Screenshot } from "./ScreenshotUpload";
import type { Note } from "./types";
import { inactiveLabel } from "./batch-types";
import { useMutation } from "../product/useMutation";
import { isJob } from "../jobs/types";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { Panel } from "../ui/Panel";
import { colors } from "../ui/theme";
export function RepairScreenshot({ note }: { note: Note }) {
  const [image, setImage] = useState<Screenshot | null>(null),
    mutation = useMutation(isJob),
    router = useRouter(),
    t = useMessages();
  if (!note.inactive_reason) return null;
  const waiting = [
    "WAITING",
    "QUEUED",
    "PROCESSING",
    "GENERATING_AUDIO",
    "GENERATING_IMAGE",
  ].includes(note.inactive_reason);
  if (waiting)
    return (
      <Panel>
        <AppText muted>
          {inactiveLabel(note.inactive_reason, t.language === "en")}
        </AppText>
        <AppText muted>{t("batch_note_waiting_not_study")}</AppText>
      </Panel>
    );
  const needsFrame = [
    "CONTEXT_REQUIRED",
    "CONTEXT_MATCH_FAILED",
    "QUALITY_CHECK_FAILED",
  ].includes(note.inactive_reason);

  return (
    <Panel style={{ borderColor: colors.danger }}>
      <AppText style={{ color: colors.danger }}>
        {inactiveLabel(note.inactive_reason, t.language === "en")}
      </AppText>
      {needsFrame ? (
        <AppText muted>
          {t(
            "batch_inactive_excluded_from_study_upload_a_frame_with_readable_su",
          )}
        </AppText>
      ) : null}
      {needsFrame ? (
        <>
          <ScreenshotUpload
            value={image}
            onChange={setImage}
            disabled={mutation.locked}
          />
          <AppButton
            label={t("batch_check_the_new_frame")}
            disabled={!image && !mutation.uncertain}
            loading={mutation.busy}
            requiresConnection
            onPress={() => {
              void mutation
                .save("POST", `/notes/${note.id}/repair`, {
                  asset_id: image?.id,
                  expected_version: note.version,
                })
                .then((job) => {
                  if (job)
                    router.push({
                      pathname: "/jobs/[id]",
                      params: { id: job.id },
                    });
                });
            }}
          />
        </>
      ) : (
        <AppText muted>{t("batch_retry_from_queue")}</AppText>
      )}
      {mutation.error ? (
        <AppText style={{ color: colors.danger }}>
          {t("batch_could_not_start_repair_refresh_the_note")} {mutation.error}
        </AppText>
      ) : null}
    </Panel>
  );
}
