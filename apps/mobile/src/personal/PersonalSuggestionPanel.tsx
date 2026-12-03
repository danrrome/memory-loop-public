import { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import { preparePersonalSuggestion, personalAiError, imageDataUrl } from "./ai-assistant";
import { readPersonalOpenAIKey } from "./openai-key";
import { personalClient } from "./runtime";
import type { PersonalSuggestion } from "./ai-types";
import type { Draft } from "../notes/draft";
import { useMessages } from "../product/i18n";
import { Panel } from "../ui/Panel";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { fieldLabel } from "../notes/fields";
import type { MessageKey } from "../locales/messages";

export function PersonalSuggestionPanel({ deckId, asset, draft, onChange, onBusy, onReviewed, disabled }: {
  deckId: string; asset?: { id: string; mime_type: string } | null; draft: Draft;
  onChange(draft: Draft): void; onBusy(busy: boolean): void;
  onReviewed(id: string, draft: Draft): void; disabled: boolean;
}) {
  const t = useMessages(), router = useRouter(), controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [result, setResult] = useState<{ suggestion: PersonalSuggestion; input: string; applied: boolean } | null>(null);
  const currentInput = JSON.stringify([deckId, asset?.id || null, draft]);
  useEffect(() => () => controller.current?.abort(), []);
  async function request() {
    if (controller.current || busy) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); onBusy(true); setError(""); setResult(null);
    try {
      const apiKey = await readPersonalOpenAIKey();
      if (!apiKey) throw Error("PERSONAL_KEY_REQUIRED");
      const client = personalClient();
      const screenshot = asset ? imageDataUrl(await client.collection.download(asset.id, asset.mime_type), asset.mime_type) : "";
      const suggestion = await preparePersonalSuggestion({ id: Crypto.randomUUID(), deck_id: deckId,
        draft: { ...draft }, asset_id: asset?.id, imageDataUrl: screenshot }, { apiKey, signal: abort.signal });
      if (abort.signal.aborted) return;
      await client.collection.storeReviewedSuggestion(suggestion);
      if (!abort.signal.aborted) setResult({ suggestion, input: currentInput, applied: false });
    } catch (failure) { if (!abort.signal.aborted) setError(personalAiError(failure)); }
    finally { controller.current = null; setBusy(false); onBusy(false); }
  }
  return <Panel>
    <AppText muted>{t("personal_ai_form_help")}</AppText>
    <AppButton secondary label={t("personal_ai_settings")} disabled={busy} onPress={() => router.push("/settings/openai")}/>
    <AppButton secondary label={t("suggest_with_ai_61420c")} disabled={busy || disabled || !deckId || !draft.word.trim()} loading={busy} onPress={() => void request()}/>
    {busy ? <>
      <AppText>{t("personal_ai_reviewing")}</AppText>
      <AppButton secondary label={t("personal_ai_cancel")} onPress={() => controller.current?.abort()}/>
    </> : null}
    {error ? <AppText accessibilityRole="alert">{error.startsWith("personal_") ? t(error as MessageKey) : error}</AppText> : null}
    {result && !result.applied ? <>
      {Object.entries(result.suggestion.fields).filter(([,value]) => value).map(([key,value]) => <AppText key={key}>{fieldLabel(key,t)}: {value}</AppText>)}
      <AppButton label={t("apply_reviewed_analysis")} disabled={disabled || currentInput !== result.input}
        onPress={() => {
          const next = { ...result.suggestion.fields };
          onChange(next); onReviewed(result.suggestion.id, { ...next }); setResult({ ...result, applied: true });
        }}/>
    </> : null}
  </Panel>;
}
