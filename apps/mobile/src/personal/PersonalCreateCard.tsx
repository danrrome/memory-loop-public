import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { randomUUID } from "expo-crypto";
import { useRouter } from "expo-router";
import { Screen } from "../ui/Screen";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { FormField } from "../ui/FormField";
import { colors } from "../ui/theme";
import { DeckPicker } from "../notes/DeckPicker";
import { useMessages } from "../product/i18n";
import { useDecks } from "../product/DecksProvider";
import type { MessageKey } from "../locales/messages";
import { readPersonalOpenAIKey } from "./openai-key";
import { personalClient } from "./runtime";
import { canIllustrate, prepareCreation, startCreation, type Creation, type CardMode, type CreationStage, type ReadyCard } from "./card-creation";

import { CreationBar } from "./CreationBar";
import { trackCreation } from "./creation-progress";

const labels: Record<CardMode, MessageKey> = { recognition:"create_recognition", typing:"create_typing", both:"create_both" };
const steps: Record<CreationStage, MessageKey> = {
  text:"create_planning", media:"create_media", voice:"create_speaking", picture:"personal_image_generating",
  review:"personal_image_reviewing", save:"create_saving",
};
// The image editor works on a saved note. Here even a successful render
// still needs a local commit, so errors must not claim the note exists.
function failure(error: unknown, stage: CreationStage): MessageKey {
  if (stage === "save") return "create_save_error";
  const e = error as {code?:string;message?:string};
  switch (e?.code || e?.message) {
    case "PERSONAL_KEY_REQUIRED": return "personal_ai_key_required";
    case "PERSONAL_KEY_REJECTED": return "personal_ai_key_rejected";
    case "VOCABULARY_PROVIDER_CREDITS": case "insufficient_quota":
    case "billing_hard_limit_reached": case "credits_exhausted": return "personal_ai_credits";
    case "RATE_LIMITED": return "personal_ai_rate_limited";
    case "PERSONAL_PROVIDER_TIMEOUT": return "personal_ai_timeout";
    case "VOCABULARY_CONTEXT_REQUIRED": return "create_context";
    case "PERSONAL_IMAGE_PLAN_FAILED": return "create_plan_error";
    case "PERSONAL_IMAGE_MODEL_UNAVAILABLE": return "create_model_error";
    case "CANCELLED": return "personal_ai_cancelled";
    default: return stage === "text" ? "personal_ai_failed" : stage === "voice" ? "create_voice_error" : "create_picture_error";
  }
}

export function PersonalCreateCard({ manual }: { manual: (deckId: string, word: string) => void }) {
  const t = useMessages(), decks = useDecks(), router = useRouter();
  const [deckId, deck] = useState(""), [mode, choose] = useState<CardMode>("both");
  const [word, edit] = useState(""), [style, select] = useState(""), [styles, history] = useState<string[]>([]);
  const [stage, show] = useState<CreationStage | null>(null), [error, warn] = useState<MessageKey | null>(null);
  const current = useRef<Creation | undefined>(undefined), pending = useRef<ReadyCard | undefined>(undefined);
  const [target,setTarget]=useState(0);
  const [saved,setSaved]=useState("");
  const lock = useRef<AbortController | null>(null), mounted = useRef(true), touched = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void personalClient().collection.illustrationPreferences().then(prefs => {
      if (mounted.current) {
        history(prefs.styles);
        if (!touched.current) select(prefs.style);
      }
    }).catch(() => {});
    return () => { mounted.current = false; lock.current?.abort(); };
  }, []);
  const path = decks.items.find(d => d.id === deckId)?.path;
  const busy = !!stage, fixed = busy || !!pending.current;
  const allowed = !!path && canIllustrate(path) && !!word.trim() && !!style.trim();
  function setStyle(value: string) { touched.current = true; select(value); warn(null); }
  async function create() {
    // A synchronous lock covers a second tap before React can redraw.
    if (saved || lock.current || (!allowed && !pending.current)) return;
    const controller = new AbortController();
    lock.current = controller;
    setTarget(0);
    const mark=trackCreation(value=>{
      if (mounted.current && lock.current===controller && !controller.signal.aborted)
        setTarget(previous=>Math.max(previous,value));
    });
    mark("start");
    let step: CreationStage = "text";
    const progress = (s: CreationStage) => { step = s; if (mounted.current) show(s); };
    warn(null);
    try {
      if (!pending.current) {
        progress("text");
        const apiKey = await readPersonalOpenAIKey();
        if (!apiKey) throw Error("PERSONAL_KEY_REQUIRED");
        current.current = startCreation({ deckId, mode, word:word.trim(), style:style.trim() }, randomUUID, current.current);
        const ready = await prepareCreation(current.current, {apiKey,signal:controller.signal,onCompleted:mark}, progress);
        if (controller.signal.aborted) throw Error("CANCELLED");
        pending.current = ready;
      }
      // An uncertain save is retried with exactly the same media and
      // receipt. It does not require a network connection or another key.
      progress("save");
      setTarget(95);
      const note = await personalClient().collection.saveCreatedCard(pending.current);
      void decks.refresh();
      if (mounted.current) { setSaved(note.id); setTarget(100); }
    } catch (e) {
      if (mounted.current) { show(null); warn(failure(e,step)); }
    } finally {
      lock.current = null;
    }
  }
  return <Screen compact bottomInset title={t("create_card")}>
    <DeckPicker value={deckId} disabled={fixed} onChange={id => { deck(id); warn(null); }}/>
    {path && !canIllustrate(path) ? <AppText muted>{t("personal_image_movie_help")}</AppText> : null}
    <View style={{gap:8}}>
      <AppText variant="caption">{t("create_mode")}</AppText>
      <View style={{flexDirection:"row",gap:6}}>
        {(["recognition","typing","both"] as const).map(item => {
          const selected = item === mode;
          return <Pressable key={item} accessibilityRole="radio" accessibilityLabel={t(labels[item])}
            aria-checked={selected} accessibilityState={{checked:selected,disabled:fixed}} disabled={fixed} onPress={()=>choose(item)}
            style={{flex:item==="recognition"?1.55:1,minHeight:46,justifyContent:"center",alignItems:"center",
              backgroundColor:selected?colors.surfaceMuted:colors.surface,borderRadius:12,borderWidth:1,borderColor:selected?colors.accent:colors.line}}>
            <AppText style={{fontSize:14,color:selected?colors.accent:colors.ink,textAlign:"center"}}>{t(labels[item])}</AppText>
          </Pressable>;
        })}
      </View>
      <AppText variant="caption" muted>{t(mode==="both"?"create_both_help":mode==="typing"?"create_typing_help":"create_recognition_help")}</AppText>
    </View>
    <FormField label={t("create_word")} autoCapitalize="none" autoCorrect={false} value={word}
      maxLength={200} editable={!fixed} onChangeText={v=>{ edit(v); warn(null); }} placeholder="waterfall"/>
    <FormField label={t("image_style")} value={style} onChangeText={setStyle} multiline editable={!fixed}
      maxLength={4000} style={{minHeight:76,textAlignVertical:"top"}} placeholder={t("personal_image_style_example")}/>
    {styles.length > 1 ? <View style={{gap:6,flexDirection:"row",flexWrap:"wrap"}}>
      {styles.filter(s=>s!==style.trim()).slice(0,3).map(s=><View key={s} style={{maxWidth:"100%"}}>
        <AppButton secondary compact disabled={fixed} label={s} onPress={()=>setStyle(s)}/>
      </View>)}
    </View> : null}
    <AppText muted variant="caption">{t("create_help")}</AppText>
    {error ? <AppText accessibilityRole="alert">{t(error)}</AppText> : null}
    {error === "personal_ai_key_required" || error === "personal_ai_key_rejected" ?
      <AppButton secondary label={t("personal_ai_settings")} onPress={()=>router.push("/settings/openai")}/> : null}
    {stage ? <CreationBar target={target} label={t(steps[stage])}
      finish={()=>{ if(saved && mounted.current) router.replace({pathname:"/notes/[id]",params:{id:saved}}); }}/>
      : <AppButton label={t(pending.current ? "retry_save_5f573a" : "create_action")}
        disabled={!allowed && !pending.current} onPress={()=>void create()}/>}
    {busy && stage !== "save" ? <AppButton secondary label={t("personal_ai_cancel")} onPress={()=>lock.current?.abort()}/> : null}
    {!fixed ? <Pressable accessibilityRole="button" onPress={()=>manual(deckId,word)}
      style={{minHeight:44,justifyContent:"center",alignItems:"center"}}>
      <AppText muted>{t("create_manual")}</AppText>
    </Pressable> : null}
  </Screen>;
}
