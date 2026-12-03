import { useState } from "react";
import { GenerationBudget } from "../../src/jobs/GenerationBudget";
import { useRouter } from "expo-router";
import { useJobs } from "../../src/jobs/useJobs";
import { JobSummary } from "../../src/jobs/JobSummary";
import { Screen } from "../../src/ui/Screen";
import { Panel } from "../../src/ui/Panel";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { useMessages } from "../../src/product/i18n";
export default function Jobs() {
  const [cursor, setCursor] = useState(""),
    remote = useJobs(undefined, cursor),
    t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("background_tasks_2dc4b9")} bottomInset>
      <GenerationBudget />
      <AppButton
        label={t("import_anki_4e75b0")}
        onPress={() => router.push("/jobs/import")}
      />
      <AppText muted>
        {t("tasks_continue_when_you_leave_this_screen_1dd9fa")}
      </AppText>
      {remote.items.map((job) => (
        <Panel key={job.id}>
          <JobSummary job={job} />
          <AppButton
            secondary
            label={t("open_b9b82a")}
            onPress={() =>
              router.push({ pathname: "/jobs/[id]", params: { id: job.id } })
            }
          />
        </Panel>
      ))}
      {remote.error ? (
        <AppText>{t("could_not_load_tasks_f4af0c")}</AppText>
      ) : !remote.busy && !remote.items.length ? (
        <AppText>{t("no_tasks_yet_495c52")}</AppText>
      ) : null}
      <AppButton
        secondary
        label={t("refresh_6c317d")}
        loading={remote.busy}
        onPress={remote.refresh}
      />
      {remote.next ? (
        <AppButton
          secondary
          label={t("older_bfbdbd")}
          onPress={() => setCursor(remote.next!)}
        />
      ) : null}
      {cursor ? (
        <AppButton
          secondary
          label={t("latest_764eda")}
          onPress={() => setCursor("")}
        />
      ) : null}
      <AppButton
        secondary
        label={t("back_to_cards_e1c6cc")}
        onPress={() => router.replace("/(tabs)/library")}
      />
    </Screen>
  );
}
