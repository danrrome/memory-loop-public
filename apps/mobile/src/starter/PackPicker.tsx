import { InstallPack } from "./InstallPack";
import { useEffect, useState } from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { ProductApiFailure } from "../api/authenticated-client";
import { useMessages, failureText } from "../product/i18n";
import { isCatalog, type StarterPack } from "./catalog";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { Panel } from "../ui/Panel";
export function PackPicker() {
  const auth = useAuthSession(),
    t = useMessages(),
    language = auth.profile?.interface_language || "ru";
  const [items, setItems] = useState<StarterPack[]>([]),
    [error, setError] = useState<string | null>(null),
    [loading, setLoading] = useState(true);
  const [installed, setInstalled] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError(null);
    setItems([]);
    if (auth.api && auth.profile)
      void auth.api
        .request(auth.profile.id, "/starter-packs", isCatalog, undefined, {
          signal: abort.signal,
        })
        .then((v) => {
          if (!abort.signal.aborted) {
            setItems(v.items);
            setInstalled(
              v.installed.map((r) => `${r.pack_id}/${r.pack_version}`),
            );
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted)
            setError(e instanceof ProductApiFailure ? e.code : "SERVER");
        })
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    return () => abort.abort();
  }, [auth.api, auth.profile?.id, attempt]);
  return (
    <>
      <AppText muted>
        {t("a_pack_becomes_your_personal_copy_you_can_skip_thi_7fbf4e")}
      </AppText>
      {loading ? <AppText>{t("loading_bea6af")}</AppText> : null}
      {error ? (
        <>
          <AppText>{failureText(error, t)}</AppText>
          <AppButton
            secondary
            label={t("retry_70466e")}
            onPress={() => setAttempt((n) => n + 1)}
          />
        </>
      ) : null}
      {!loading && !error && !items.length ? (
        <AppText>
          {t("no_packs_are_available_yet_create_your_own_deck_57aab9")}
        </AppText>
      ) : null}
      {items.map((p) => (
        <Panel key={`${p.id}/${p.version}`}>
          <AppText variant="heading">{p.title[language]}</AppText>
          <AppText>{p.description[language]}</AppText>
          <AppText muted>
            {p.note_count} {t("words_c98a64")} · {p.card_count}{" "}
            {t("cards_b031c9")} · v{p.version}
          </AppText>
          <AppText variant="caption" muted>
            {p.id === "english-everyday"
              ? t("starter_original_notice")
              : p.rights.notice}
          </AppText>
          <InstallPack
            pack={p}
            installed={installed.includes(`${p.id}/${p.version}`)}
          />
        </Panel>
      ))}
    </>
  );
}
