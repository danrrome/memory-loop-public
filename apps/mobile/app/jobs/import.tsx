import { useEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { pickAnki } from "../../src/jobs/pick-anki";
import { isJob } from "../../src/jobs/types";
import { DeckPicker } from "../../src/notes/DeckPicker";
import { ProductApiFailure } from "../../src/api/authenticated-client";
import { useMessages } from "../../src/product/i18n";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Screen } from "../../src/ui/Screen";
type Upload = { id: string; mime_type: string; byte_size: number };
const isUpload = (v: unknown): v is Upload =>
  !!v &&
  /^[0-9a-f-]{36}$/.test((v as Upload).id) &&
  (v as Upload).mime_type === "application/zip";
export default function ImportAnki() {
  const auth = useAuthSession(),
    owner = auth.profile?.id,
    t = useMessages(),
    router = useRouter();
  const [deck, setDeck] = useState(""),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [locked, setLocked] = useState(false);
  const state = useRef<{
    owner?: string;
    bytes?: Uint8Array;
    uploadKey: string;
    jobKey: string;
    asset?: string;
    deck?: string;
  }>({ uploadKey: randomUUID(), jobKey: randomUUID() });
  const abort = useRef(new AbortController()),
    serial = useRef(0),
    working = useRef(false);
  useEffect(() => {
    serial.current++;
    abort.current.abort();
    abort.current = new AbortController();
    state.current = { owner, uploadKey: randomUUID(), jobKey: randomUUID() };
    setName("");
    setDeck("");
    setLocked(false);
    setBusy(false);
    working.current = false;
    return () => {
      serial.current++;
      abort.current.abort();
      state.current.bytes = undefined;
    };
  }, [owner]);
  async function choose() {
    if (working.current) return;
    const v = serial.current;
    setError("");
    try {
      const selected = await pickAnki();
      if (v !== serial.current || !selected) return;
      state.current = {
        owner,
        bytes: selected.bytes,
        uploadKey: randomUUID(),
        jobKey: randomUUID(),
      };
      setName(selected.name);
    } catch {
      if (v === serial.current)
        setError(t("choose_an_apkg_archive_up_to_64_mib_b8b827"));
    }
  }
  async function start() {
    const s = state.current,
      v = serial.current;
    if (
      working.current ||
      !auth.api ||
      !owner ||
      s.owner !== owner ||
      !s.bytes ||
      !deck
    )
      return;
    working.current = true;
    setBusy(true);
    setLocked(true);
    setError("");
    s.deck ||= deck;
    try {
      if (!s.asset) {
        const uploaded = await auth.api.request(
          owner,
          "/media",
          isUpload,
          { method: "POST", path: "/media", key: s.uploadKey },
          { upload: s.bytes, signal: abort.current.signal, timeoutMs: 120000 },
        );
        s.asset = uploaded.id;
      }
      const job = await auth.api.request(
        owner,
        "/imports",
        isJob,
        {
          method: "POST",
          path: "/imports",
          key: s.jobKey,
          body: { asset_id: s.asset, deck_id: s.deck },
        },
        { signal: abort.current.signal },
      );
      if (v !== serial.current) return;
      s.bytes = undefined;
      router.replace({ pathname: "/jobs/[id]", params: { id: job.id } });
    } catch (e) {
      if (v !== serial.current) return;
      const uncertain = e instanceof ProductApiFailure && e.uncertain;
      setError(
        uncertain
          ? t("the_server_response_was_lost_retry_to_recover_the__c96adb")
          : t("could_not_submit_the_archive_check_your_connection_c95b6b"),
      );
      if (!uncertain) {
        setLocked(false);
        s.deck = undefined;
        s.jobKey = randomUUID();
      }
    } finally {
      if (v === serial.current) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <Screen title={t("anki_import_27b874")} bottomInset>
      <AppText>
        {t("english_context_card_kiku_kaishi_and_kana_new_card_d7a839")}
      </AppText>
      <AppText muted>
        {t("the_file_and_media_are_private_to_your_account_kee_cd86f0")}
      </AppText>
      <DeckPicker
        disabled={locked}
        value={deck}
        onChange={(v) => {
          if (!locked) setDeck(v);
        }}
      />
      <AppButton
        secondary
        label={t("choose_apkg_3d06b9")}
        disabled={locked}
        onPress={() => void choose()}
      />
      {name ? <AppText>{name}</AppText> : null}
      {error ? <AppText>{error}</AppText> : null}
      <AppButton
        label={locked ? t("retry_submission_50d821") : t("start_import_7cfc47")}
        disabled={!name || !deck}
        loading={busy}
        requiresConnection
        onPress={() => void start()}
      />
      <AppButton
        secondary
        label={t("all_tasks_dc1cc8")}
        onPress={() => router.replace("/jobs")}
      />
    </Screen>
  );
}
