import { createContext, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useMessages } from "../product/i18n";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import type { ImageMark } from "./image-replacements";
import { personalClient } from "./runtime";

// Only the study screen provides an ID. Images in the editor, preview and
// other screens use the same viewer without any study-specific controls.
export const StudyImageCard = createContext<string | null>(null);

export function ImageReplacementAction({ cardId, assetId }: { cardId: string; assetId: string }) {
  const t = useMessages();
  const [target, setTarget] = useState<ImageMark | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);

  // This component mounts only while the full-size image is visible.
  // No extra database request runs on the ordinary path to the next card.
  useEffect(() => {
    let live = true;
    setTarget(null);
    setFailed(false);
    void personalClient().collection.imageMark(cardId, assetId).then(value => {
      if (live) setTarget(value);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [cardId, assetId, retry]);

  async function change() {
    if (!target || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const marked = !target.marked;
      await personalClient().collection.setImageMark(target.noteId, target.assetId, marked);
      setTarget({ ...target, marked });
    } catch {
      // A folder write may have succeeded despite a lost confirmation.
      // Re-read the flag before offering another change.
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (failed) return <View style={{ gap: 8 }}>
    <AppText accessibilityRole="alert">{t("image_mark_error")}</AppText>
    <AppButton secondary label={t("refresh_6c317d")} onPress={() => setRetry(n => n + 1)} />
  </View>;
  if (!target) return null;
  return <View style={{ gap: 8 }}>
    {target.marked ? <AppText accessibilityLiveRegion="polite" variant="caption"
      style={{ color: colors.successInk, textAlign: "center" }}>{t("image_marked")}</AppText> : null}
    <AppButton secondary loading={busy} label={t(target.marked ? "image_unmark" : "image_mark")}
      onPress={() => void change()} />
  </View>;
}
