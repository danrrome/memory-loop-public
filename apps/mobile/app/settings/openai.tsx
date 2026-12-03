import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { useRouter } from "expo-router";
import { isPersonal } from "../../src/personal/edition";
import { hasPersonalOpenAIKey, savePersonalOpenAIKey, removePersonalOpenAIKey } from "../../src/personal/openai-key";
import { Screen } from "../../src/ui/Screen";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { FormField } from "../../src/ui/FormField";
import { useMessages } from "../../src/product/i18n";
import type { MessageKey } from "../../src/locales/messages";

export default function OpenAISettings() {
  const t = useMessages(), router = useRouter();
  const [key, setKey] = useState(""), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<MessageKey | "">("");
  useEffect(() => {
    if (isPersonal) void hasPersonalOpenAIKey().then(setSaved).catch(() => setMessage("personal_ai_key_storage_failed"));
    // Do not leave a pasted credential in an inactive form.
    const subscription = AppState.addEventListener("change", state => { if (state !== "active") setKey(""); });
    return () => subscription.remove();
  }, []);
  async function change(remove = false) {
    if (busy || !isPersonal) return;
    setBusy(true); setMessage("");
    try {
      if (remove) await removePersonalOpenAIKey(); else await savePersonalOpenAIKey(key);
      setKey(""); setSaved(!remove); setMessage(remove ? "personal_ai_key_removed" : "personal_ai_key_saved");
    } catch (error) { setMessage((error as Error).message === "PERSONAL_KEY_FORMAT" ? "personal_ai_key_format" : "personal_ai_key_storage_failed"); }
    finally { setBusy(false); }
  }
  return <Screen title={t("personal_ai_settings")} bottomInset>
    {isPersonal ? <>
      <AppText>{t("personal_ai_key_help")}</AppText>
      <AppText>{t(saved ? "personal_ai_key_present" : "personal_ai_key_absent")}</AppText>
      <FormField label={t(saved ? "personal_ai_replace_key" : "personal_ai_enter_key")} value={key} onChangeText={setKey}
        secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off"
        maxLength={512} editable={!busy}/>
      <AppButton label={t("save_945c93")} disabled={busy || !key.trim()} onPress={() => void change()}/>
      {saved ? <AppButton secondary label={t("personal_ai_remove_key")} disabled={busy} onPress={() => void change(true)}/> : null}
      {message ? <AppText accessibilityLiveRegion="polite">{t(message)}</AppText> : null}
    </> : <AppText>{t("personal_ai_personal_only")}</AppText>}
    <AppButton secondary label={t("back_67e3d1")} onPress={() => router.back()}/>
  </Screen>;
}
