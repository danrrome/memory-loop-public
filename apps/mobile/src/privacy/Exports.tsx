import { Linking } from "react-native";
import { getAuthRuntimeConfig } from "../auth/client-instance";
import { useCallback, useRef, useState } from "react";
import { useRouter, useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { useMutation } from "../product/useMutation";
import { useMessages, failureText } from "../product/i18n";
import { isJob } from "../jobs/types";
import { saveExport } from "./save-export";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
type Export = {
  id: string;
  byte_size: string;
  created_at: string;
  expires_at: string;
  sha256: string;
};
const isExports = (v: unknown): v is { items: Export[] } =>
  !!v &&
  Array.isArray((v as any).items) &&
  (v as any).items.every(
    (e: Export) =>
      /^[0-9a-f-]{36}$/.test(e.id) &&
      /^\d+$/.test(e.byte_size) &&
      Number.isFinite(Date.parse(e.expires_at)),
  );
export function Exports() {
  const auth = useAuthSession(),
    t = useMessages(),
    router = useRouter(),
    mutation = useMutation(isJob),
    owner = auth.profile?.id;
  const [largeExport, setLargeExport] = useState(false);
  const [items, setItems] = useState<Export[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    abort = useRef<AbortController | null>(null);
  async function refresh() {
    if (!auth.api || !owner) return;
    try {
      const data = await auth.api.request(owner, "/account/exports", isExports);
      setItems(data.items);
    } catch {
      setError(t("could_not_load_exports_85a418"));
    }
  }
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => abort.current?.abort();
    }, [auth.api, owner, auth.refreshEpoch]),
  );
  async function create() {
    const job = await mutation.save("POST", "/account/exports", {});
    if (job) router.push({ pathname: "/jobs/[id]", params: { id: job.id } });
  }
  async function download(e: Export) {
    if (!auth.api || !owner || busy) return;
    setBusy(true);
    setError("");
    setLargeExport(false);
    abort.current = new AbortController();
    try {
      await saveExport(
        auth.api,
        owner,
        e.id,
        Number(e.byte_size),
        abort.current.signal,
      );
    } catch (e) {
      const tooLarge = e instanceof Error && e.message === "EXPORT_WEB_LIMIT";
      setLargeExport(tooLarge);
      setError(
        tooLarge
          ? t("for_archives_larger_than128mib_use_the_data_page_o_b1eb77")
          : t("download_failed_refresh_the_list_and_retry_258654"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <AppText>
        {t("zip_settings_decks_notes_cards_history_and_linked__aafc0b")}
      </AppText>
      <AppButton
        requiresConnection
        label={t("create_export_60a9e2")}
        loading={mutation.busy}
        onPress={() => void create()}
      />
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        secondary
        requiresConnection
        label={t("refresh_exports_6ceb9a")}
        onPress={() => void refresh()}
      />
      {items.map((e) => (
        <AppButton
          key={e.id}
          requiresConnection
          secondary
          loading={busy}
          label={t("download_zip_before_545388") + t.dateTime(e.expires_at)}
          onPress={() => void download(e)}
        />
      ))}
      {error ? <AppText>{error}</AppText> : null}
      {largeExport ? (
        <AppButton
          secondary
          label={t("open_website_data_page_78658a")}
          onPress={() => {
            const base = getAuthRuntimeConfig()?.apiBaseUrl;
            if (base) void Linking.openURL(new URL("/account-data", base).href);
          }}
        />
      ) : null}
    </>
  );
}
