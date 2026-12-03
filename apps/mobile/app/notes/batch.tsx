import { useMessages } from "../../src/product/i18n";
import { useDecks } from "../../src/product/DecksProvider";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { randomUUID } from "expo-crypto";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { ProductApiFailure } from "../../src/api/authenticated-client";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { FormField } from "../../src/ui/FormField";
import { Choices } from "../../src/ui/Choices";
import { Panel } from "../../src/ui/Panel";
import { colors } from "../../src/ui/theme";
import { DeckPicker } from "../../src/notes/DeckPicker";
import { PrivateImage } from "../../src/cards/PrivateImage";
import { GenerationBudget } from "../../src/jobs/GenerationBudget";
import { useMutation } from "../../src/product/useMutation";
import {
  batchWords,
  isBatch,
  inactiveLabel,
  type UploadDraft,
  type NoteBatch,
} from "../../src/notes/batch-types";
import {
  claimUpload,
  loadUpload,
  saveUpload,
  selectBatchFiles,
  readBatchFile,
  removeBatchFile,
} from "../../src/notes/batch-storage";
export default function BatchNotes() {
  const decks = useDecks(),
    auth = useAuthSession(),
    owner = auth.profile?.id,
    router = useRouter(),
    { id } = useLocalSearchParams<{ id?: string }>(),
    t = useMessages(),
    english = t.language === "en";
  const empty = (): UploadDraft => ({
    deck: "",
    words: "",
    mode: "none",
    style: "",
    files: [],
    createKey: randomUUID(),
    runKey: randomUUID(),
  });
  const [draft, setDraft] = useState<UploadDraft>(empty),
    [batch, setBatch] = useState<NoteBatch | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [history, setHistory] = useState<
      Array<{ id: string; mode: string; created_at: string }>
    >([]),
    [selected, setSelected] = useState<string[]>([]),
    [style, setStyle] = useState(""),
    [loaded, setLoaded] = useState(false),
    [uploadCount, setUploadCount] = useState(0),
    [page, setPage] = useState(0);
  const intent = useMutation(isBatch),
    serial = useRef(0),
    working = useRef(false),
    ready = useRef(false),
    draftRef = useRef(draft);
  const batchId = id || draft.batchId;
  useEffect(() => {
    setPage(0);
    setSelected([]);
    setStyle("");
  }, [batchId]);
  // Save receipts in order. A slower older write must not overwrite a newer
  // upload checkpoint. Everything is keyed by the currently verified account.
  const writes = useRef(Promise.resolve());
  function persist(value: UploadDraft) {
    draftRef.current = value;
    setDraft(value);
    if (owner)
      writes.current = writes.current
        .catch(() => {})
        .then(() => saveUpload(owner, value));
    return writes.current;
  }
  useEffect(() => {
    const epoch = ++serial.current;
    ready.current = false;
    setLoaded(false);
    setBatch(null);
    setSelected([]);
    setError("");
    if (owner)
      void loadUpload(owner)
        .then((value) => {
          if (epoch !== serial.current) return;
          const next = value || empty();
          draftRef.current = next;
          setDraft(next);
          ready.current = true;
          setLoaded(true);
        })
        .catch(() => setError(t("batch_could_not_open_the_saved_upload")));
    return () => {
      serial.current++;
    };
  }, [owner]);
  useFocusEffect(
    useCallback(() => {
      if (!owner || !auth.api) return;
      let active = true,
        timer: ReturnType<typeof setTimeout>;
      const refresh = async () => {
        try {
          if (batchId) {
            const next = await auth.api!.request(
              owner,
              "/batches/" + batchId,
              isBatch,
            );
            if (!active) return;
            setBatch(next);
            setStyle((old) => old || next.style);
            void decks.refresh();
            if (next.running_jobs) timer = setTimeout(refresh, 3000);
          }
          const page = await auth.api!.request(
            owner,
            "/batches",
            (
              v,
            ): v is {
              items: Array<{ id: string; mode: string; created_at: string }>;
            } => !!v && Array.isArray((v as { items: unknown[] }).items),
          );
          if (active) setHistory(page.items);
        } catch {
          if (active) {
            setError(
              t("batch_could_not_refresh_the_queue_completed_cards_are_saved"),
            );
            timer = setTimeout(refresh, 5000);
          }
        }
      };
      void refresh();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [owner, auth.api, batchId, intent.busy, !!batch?.running_jobs]),
  );
  function change(patch: Partial<UploadDraft>) {
    if (!busy && !draft.batchId && !draft.frozen)
      void persist({ ...draftRef.current, ...patch }).catch(() =>
        setError(t("batch_could_not_save_the_draft")),
      );
  }
  // Сначала сохраняем новые файлы и манифест, лишь потом удаляем старые
  // локальные копии. Оригиналы из галереи приложение не удаляет.
  async function choose() {
    if (!owner || working.current) return;
    const epoch = serial.current;
    setBusy(true);
    working.current = true;
    setError("");
    try {
      const files = await selectBatchFiles(owner);
      if (epoch !== serial.current) {
        for (const file of files) await removeBatchFile(owner, file);
        return;
      }
      if (!files.length) return;
      const old = draftRef.current;
      await persist({ ...old, files, mode: "upload" });
      for (const file of old.files) await removeBatchFile(owner, file);
    } catch {
      setError(
        t("batch_choose_up_to_100_png_jpeg_webp_images_up_to_8_mib_each"),
      );
    } finally {
      working.current = false;
      if (epoch === serial.current) setBusy(false);
    }
  }
  // Один владелец — одна передача. Снимок запроса и режим пробы фиксируются
  // до сети, чтобы потеря ответа не превратила пробу в запуск всей сотни.
  async function start(sample = false) {
    if (working.current || !ready.current || !owner || !auth.api) return;
    const release = claimUpload(owner);
    if (!release) {
      setError(
        t("batch_a_previous_upload_is_finishing_its_request_retry_in_a_few_se"),
      );
      return;
    }
    const epoch = serial.current;
    working.current = true;
    setBusy(true);
    setError("");
    let priorCreateAttempt = false;
    try {
      let d = draftRef.current;
      priorCreateAttempt = !!d.creationAttempted;
      d = {
        ...d,
        frozen: true,
        runSample: d.runSample ?? sample,
        ...(!d.batchId ? { creationAttempted: true } : {}),
      };
      // Reconfirm local persistence before every network attempt, including a
      // retry after a temporary storage failure or token refresh.
      await persist(d);
      if (!d.batchId) {
        const created = await auth.api.request(owner, "/batches", isBatch, {
          method: "POST",
          path: "/batches",
          key: d.createKey,
          body: {
            deck_id: d.deck,
            words: batchWords(d.words),
            mode: d.mode,
            style: d.style,
            expected_images: d.mode === "upload" ? d.files.length : 0,
          },
        });
        if (epoch !== serial.current) return;
        d = { ...d, batchId: created.id };
        await persist(d);
        setBatch(created);
      }
      // Держим в памяти байты лишь одного кадра. После каждого подтверждения
      // сохраняем квитанцию; следующий запуск пропустит этот файл.
      for (let index = 0; index < d.files.length; index++) {
        if (epoch !== serial.current) return;
        let file = d.files[index];
        if (file.registered) {
          setUploadCount(index + 1);
          continue;
        }
        if (!file.assetId) {
          const bytes = await readBatchFile(owner, file);
          const asset = await auth.api.request(
            owner,
            "/media",
            (v): v is { id: string } =>
              !!v && /^[0-9a-f-]{36}$/.test((v as { id: string }).id),
            { method: "POST", path: "/media", key: file.uploadKey },
            { upload: bytes, uploadMime: file.mime, timeoutMs: 120000 },
          );
          file = { ...file, assetId: asset.id };
          d = { ...d, files: d.files.map((f, i) => (i === index ? file : f)) };
          await persist(d);
        }
        await auth.api.request(
          owner,
          "/batches/" + d.batchId + "/images",
          (v): v is { registered: true } =>
            !!v && (v as { registered: boolean }).registered === true,
          {
            method: "POST",
            path: "/batches/" + d.batchId + "/images",
            key: file.registerKey,
            body: { ordinal: index, asset_id: file.assetId },
          },
        );
        file = { ...file, registered: true };
        d = { ...d, files: d.files.map((f, i) => (i === index ? file : f)) };
        await persist(d);
        await removeBatchFile(owner, file);
        setUploadCount(index + 1);
      }
      const path = "/batches/" + d.batchId + "/run";
      const next = await auth.api.request(owner, path, isBatch, {
        method: "POST",
        path,
        key: d.runKey,
        body: { sample: d.runSample || false },
      });
      if (epoch !== serial.current) return;
      setBatch(next);
      await persist({ ...d, submitted: true });
    } catch (e) {
      if (epoch !== serial.current) return;
      if (
        e instanceof ProductApiFailure &&
        !e.uncertain &&
        !priorCreateAttempt &&
        [
          "INVALID_REQUEST",
          "NOT_FOUND",
          "AI_CONSENT_REQUIRED",
          "FORBIDDEN",
          "RATE_LIMITED",
        ].includes(e.code) &&
        !draftRef.current.batchId
      )
        await persist({
          ...draftRef.current,
          frozen: false,
          creationAttempted: false,
          runSample: undefined,
          createKey: randomUUID(),
        });
      if (epoch === serial.current)
        setError(
          e instanceof ProductApiFailure && e.code === "RATE_LIMITED"
            ? t(
                "batch_daily_budget_reached_the_batch_and_files_are_saved_resume_la",
              )
            : t(
                "batch_upload_stopped_resume_to_recover_confirmed_files_and_cards_w",
              ),
        );
    } finally {
      release();
      working.current = false;
      if (epoch === serial.current) setBusy(false);
    }
  }
  async function run(body: unknown) {
    if (!batch) return;
    const next = await intent.save(
      "POST",
      "/batches/" + batch.id + "/run",
      body,
    );
    if (next) {
      setBatch(next);
      setSelected([]);
    }
  }
  const words = batchWords(draft.words),
    locked = busy || intent.locked || !loaded,
    valid =
      loaded &&
      !!draft.deck &&
      words.length > 0 &&
      words.length <= 100 &&
      words.every((w) => w.length <= 200) &&
      (draft.mode !== "upload" || draft.files.length > 0) &&
      (draft.mode !== "generate" || !!draft.style.trim());
  return (
    <Screen title={t("batch_add_a_list")} bottomInset>
      <GenerationBudget />
      {!batchId ? (
        <>
          <DeckPicker
            value={draft.deck}
            onChange={(deck) =>
              change({
                deck,
                ...(/(?:^|::)movies(?:$|::)/i.test(
                  decks.items.find((d) => d.id === deck)?.path || "",
                ) && draft.mode === "generate"
                  ? { mode: "upload" as const }
                  : {}),
              })
            }
            disabled={locked || draft.frozen}
          />
          <FormField
            label={t("batch_words_and_phrases_one_per_line_up_to_100")}
            value={draft.words}
            onChangeText={(words) => change({ words })}
            multiline
            maxLength={20500}
            editable={!locked && !draft.frozen}
            style={{ minHeight: 160, textAlignVertical: "top" }}
          />
          <AppText muted>{words.length}/100</AppText>
          <Choices
            label={t("batch_images")}
            selected={[draft.mode]}
            disabled={locked || draft.frozen}
            onChange={(mode) => change({ mode: mode as UploadDraft["mode"] })}
            options={[
              { value: "none", label: t("batch_no_image") },
              { value: "upload", label: t("batch_upload_frames") },
              { value: "generate", label: t("batch_generate") },
            ].filter(
              (o) =>
                o.value !== "generate" ||
                !/(?:^|::)movies(?:$|::)/i.test(
                  decks.items.find((d) => d.id === draft.deck)?.path || "",
                ),
            )}
          />
          {draft.mode === "upload" ? (
            <>
              <AppButton
                secondary
                label={t("batch_choose_up_to_100_frames")}
                onPress={() => void choose()}
                loading={busy}
                disabled={!!draft.frozen}
              />
              <AppText muted>
                {draft.files.length}{" "}
                {t(
                  "batch_files_order_does_not_matter_subtitles_determine_the_match",
                )}
              </AppText>
            </>
          ) : null}
          {draft.mode === "generate" ? (
            <FormField
              label={t("image_style")}
              value={draft.style}
              onChangeText={(style) => change({ style })}
              multiline
              maxLength={4000}
              editable={!locked && !draft.frozen}
            />
          ) : null}
        </>
      ) : null}
      {!draft.submitted && !id ? (
        <>
          <AppButton
            label={
              draft.batchId || draft.frozen
                ? t("batch_resume_upload")
                : t("batch_add_all")
            }
            loading={busy}
            disabled={!draft.batchId && !valid}
            requiresConnection
            onPress={() => void start(false)}
          />
          {!draft.batchId && !draft.frozen && draft.mode === "generate" ? (
            <AppButton
              secondary
              label={t("batch_try_3_words_first")}
              disabled={!valid}
              loading={busy}
              onPress={() => void start(true)}
            />
          ) : null}
          {uploadCount ? (
            <AppText>
              {t("batch_files_uploaded")} {uploadCount}/{draft.files.length}
            </AppText>
          ) : null}
        </>
      ) : null}
      {error ? (
        <AppText style={{ color: colors.danger }}>{error}</AppText>
      ) : null}
      {batch ? (
        <>
          <AppText>
            {batch.items.filter((i) => i.status === "ready").length}/
            {batch.items.length}{" "}
            {t("batch_ready_completed_cards_do_not_need_to_be_added_again")}
          </AppText>
          {batch.running_jobs ? (
            <AppText muted>
              {t("batch_queued_tasks", { count: batch.running_jobs })}
            </AppText>
          ) : null}
          {batch.blocked_reason ? (
            <AppText style={{ color: colors.danger }}>
              {inactiveLabel(batch.blocked_reason, english)}
            </AppText>
          ) : null}
          <AppButton
            secondary
            label={
              intent.uncertain
                ? t("batch_retry_the_same_request")
                : t("batch_continue_remaining_retry_errors")
            }
            loading={intent.busy}
            disabled={busy}
            onPress={() => void run({})}
          />
          {batch.mode === "generate" ? (
            <>
              <FormField
                label={t("batch_style_for_regeneration")}
                value={style}
                onChangeText={setStyle}
                maxLength={4000}
                multiline
                editable={!locked}
              />
              <AppButton
                secondary
                label={t("batch_regenerate_selected")}
                disabled={!selected.length || locked}
                onPress={() => void run({ regenerate_ids: selected, style })}
              />
              <AppButton
                secondary
                label={t("batch_regenerate_all_completed")}
                disabled={
                  locked || !batch.items.some((i) => i.status === "ready")
                }
                onPress={() =>
                  void run({
                    regenerate_ids: batch.items
                      .filter((i) => i.status === "ready")
                      .map((i) => i.id),
                    style,
                  })
                }
              />
            </>
          ) : null}
          {intent.error ? (
            <AppText style={{ color: colors.danger }}>
              {t("batch_request_failed_results_are_saved")} {intent.error}
            </AppText>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {batch.items.slice(page * 12, page * 12 + 12).map((item) => (
              <Panel
                key={item.id}
                style={{
                  width: "47%",
                  padding: 8,
                  borderColor:
                    item.status === "inactive" ? colors.danger : colors.line,
                }}
              >
                <AppText numberOfLines={2}>{item.word}</AppText>
                {item.image ? (
                  <PrivateImage asset={{ type: "image", ...item.image }} />
                ) : null}
                <AppText
                  variant="caption"
                  style={{
                    color:
                      item.status === "inactive" ||
                      item.job?.status === "failed"
                        ? colors.danger
                        : colors.muted,
                  }}
                >
                  {item.status === "ready" &&
                  item.job?.kind === "image" &&
                  item.job.status === "failed"
                    ? t("batch_image_update_failed_previous_kept")
                    : item.status === "ready" &&
                        item.job?.kind === "image" &&
                        ["queued", "running"].includes(item.job.status)
                      ? t("batch_image_queued")
                      : item.status === "ready"
                        ? t("batch_ready")
                        : inactiveLabel(item.inactive_reason, english)}
                </AppText>
                {batch.mode === "generate" && item.status === "ready" ? (
                  <AppButton
                    compact
                    secondary
                    label={
                      selected.includes(item.id)
                        ? t("batch_selected")
                        : t("batch_select")
                    }
                    disabled={locked}
                    onPress={() =>
                      setSelected((old) =>
                        old.includes(item.id)
                          ? old.filter((id) => id !== item.id)
                          : [...old, item.id],
                      )
                    }
                  />
                ) : null}
                <AppButton
                  compact
                  secondary
                  label={t("batch_open_card")}
                  onPress={() =>
                    router.push({
                      pathname: "/notes/[id]",
                      params: { id: item.id },
                    })
                  }
                />
              </Panel>
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <AppButton
              compact
              secondary
              label={t("batch_previous")}
              disabled={page === 0}
              onPress={() => setPage((p) => p - 1)}
            />
            <AppText>
              {page + 1}/{Math.max(1, Math.ceil(batch.items.length / 12))}
            </AppText>
            <AppButton
              compact
              secondary
              label={t("batch_next")}
              disabled={(page + 1) * 12 >= batch.items.length}
              onPress={() => setPage((p) => p + 1)}
            />
          </View>
          {draft.submitted && !id ? (
            <AppButton
              secondary
              label={t("batch_new_batch")}
              disabled={locked}
              onPress={() => {
                void persist(empty());
                setBatch(null);
                setStyle("");
              }}
            />
          ) : null}
        </>
      ) : null}
      <AppText variant="heading">{t("batch_recent_batches")}</AppText>
      {history.map((h) => (
        <AppButton
          key={h.id}
          secondary
          label={
            t.dateTime(h.created_at, auth.profile?.study_time_zone) +
            " · " +
            (h.mode === "upload"
              ? t("batch_frames")
              : h.mode === "generate"
                ? t("batch_generation")
                : t("batch_no_image"))
          }
          onPress={() =>
            router.push({ pathname: "/notes/batch", params: { id: h.id } })
          }
        />
      ))}
    </Screen>
  );
}
