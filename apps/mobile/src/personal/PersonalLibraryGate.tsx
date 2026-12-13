import { useEffect, useState, type PropsWithChildren } from "react";
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import { Screen } from "../ui/Screen";
import { AppText } from "../ui/AppText";
import { colors, radius, spacing } from "../ui/theme";
import { useMessages } from "../product/i18n";
import { choosePersonalStorage, preparePersonalStorage, type StorageProgress } from "./storage";
import { PersonalStartupScreen } from "./PersonalStartupScreen";

export function PersonalLibraryGate({ children }: PropsWithChildren) {
  const t = useMessages();
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(true);
  const [automaticOpening, setAutomaticOpening] = useState(true);
  const [checkingMedia, setCheckingMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const report: StorageProgress = (stage, done = 0, total = 0) => {
    setCheckingMedia(stage === "media");
    setProgress(stage === "media" ? t("personal_checking_files", { done, total }) : t("personal_opening_library"));
  };
  const failed = (failure: unknown) => {
    const nativeCode = (failure as { code?: unknown })?.code;
    const code = typeof nativeCode === "string" ? nativeCode : failure instanceof Error ? failure.message : "";
    setError(t(code.includes("BUSY") ? "personal_folder_busy" : code.includes("NOT_EMPTY") || code.includes("DIFFERENT_COLLECTION")
      ? "personal_choose_empty_or_original" : code.includes("LOCAL_FOLDER") ? "personal_choose_local_folder" : "personal_folder_unavailable"));
  };
  useEffect(() => {
    let live = true;
    void preparePersonalStorage(report).then(value => { if (live) setReady(value); })
      .catch(failure => { if (live) failed(failure); }).finally(() => {
        if (live) { setBusy(false); setAutomaticOpening(false); }
      });
    return () => { live = false; };
  }, []);
  async function choose() {
    if (busy) return;
    setBusy(true); setError(null);
    try { setReady(await choosePersonalStorage(report)); }
    catch (failure) { failed(failure); }
    finally { setBusy(false); }
  }
  if (ready) return children;
  // A saved-folder check begins before we know whether setup is necessary.
  // Keep its form out of the normal launch path; never hide a real failure.
  if (busy && automaticOpening) return <PersonalStartupScreen label={checkingMedia ? progress : t("loading_e98d66")} />;
  return <Screen title={t("personal_folder_title")} description={t("personal_folder_description")} bottomInset>
    <AppText muted>{t("personal_folder_restore_help")}</AppText>
    {busy ? <><ActivityIndicator color={colors.accent} /><AppText accessibilityLiveRegion="polite">{progress || t("personal_opening_library")}</AppText></> : null}
    {error ? <AppText accessibilityRole="alert" style={{ color: colors.danger }}>{error}</AppText> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={t("personal_choose_folder")} accessibilityState={{ disabled: busy }} disabled={busy}
      onPress={() => void choose()} style={[styles.button, busy && { opacity: 0.5 }]}>
      <AppText style={{ color: colors.page, textAlign: "center", fontWeight: "600" }}>{t("personal_choose_folder")}</AppText>
    </Pressable>
  </Screen>;
}
const styles = StyleSheet.create({ button: { backgroundColor: colors.accent, minHeight: 48, borderRadius: radius.control,
  padding: spacing.md, justifyContent: "center" } });
