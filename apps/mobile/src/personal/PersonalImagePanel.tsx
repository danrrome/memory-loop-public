import { useEffect, useRef, useState } from "react";
import { Image } from "react-native";
import { useRouter } from "expo-router";
import { randomUUID } from "expo-crypto";
import type { Note } from "../notes/types";
import { Panel } from "../ui/Panel";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { FormField } from "../ui/FormField";
import { PrivateImage } from "../cards/PrivateImage";
import { useMessages } from "../product/i18n";
import { useDecks } from "../product/DecksProvider";
import { readPersonalOpenAIKey } from "./openai-key";
import { personalClient } from "./runtime";
import { personalAiError, imageDataUrl } from "./ai-assistant";
import { generatePersonalIllustration, type PersonalIllustration } from "./image-generation";
import type { MessageKey } from "../locales/messages";

/** Generate, inspect, then explicitly attach. The current image is never
 * replaced by a loading placeholder or by an unreviewed provider response. */
export function PersonalImagePanel({ note, onSaved }: { note: Note; onSaved(): void }) {
  const t = useMessages(), router = useRouter(), decks = useDecks();
  const [style,setStyle] = useState(""), [busy,setBusy] = useState(false), [stage,setStage] = useState(false);
  const [saving,setSaving] = useState(false), [error,setError] = useState<MessageKey | "">("");
  const [result,setResult] = useState<{id:string;version:number;image:PersonalIllustration;preview:string}|null>(null);
  const controller = useRef<AbortController|null>(null), applying = useRef(false);
  const [existingMime,setExistingMime] = useState("");
  const existing = note.media.find(m=>m.kind==="image" && note.fields.image?.includes(m.id))
    || note.media.find(m=>m.kind==="image");
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{setResult(null);setStyle("");setError("");},[note.id]);
  useEffect(()=>{
    let live=true;setExistingMime("");
    void personalClient().collection.illustrationPreferences(existing?.id).then(value=>{
      if(live){setExistingMime(value.mime);setStyle(current=>current || value.style);}
    }).catch(()=>{});
    return()=>{live=false;};
  },[note.id,existing?.id]);
  const movie = decks.items.some(d=>d.id===note.deck_id && /(?:^|::)movies(?:$|::)/i.test(d.path));
  if (note.note_type !== "english_context") return null;
  async function generate() {
    if (controller.current || busy || saving) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true);setStage(false);setError("");setResult(null);
    try {
      const apiKey = await readPersonalOpenAIKey(); if (!apiKey) throw Error("PERSONAL_KEY_REQUIRED");
      const image = await generatePersonalIllustration(note.fields,style,{apiKey,signal:abort.signal},()=>{if(!abort.signal.aborted)setStage(true);});
      if (!abort.signal.aborted) setResult({id:randomUUID(),version:note.version,image,preview:imageDataUrl(image.bytes,"image/png")});
    } catch (e) {
      if (!abort.signal.aborted) {
        const code = (e as Error).message;
        setError(code==="PERSONAL_IMAGE_REVIEW_FAILED" ? "personal_image_review_failed" : code==="PERSONAL_IMAGE_INPUT_REQUIRED" ? "personal_image_input_required" : personalAiError(e) as MessageKey);
      }
    } finally {controller.current=null;setBusy(false);}
  }
  async function save() {
    if (!result || applying.current) return;
    applying.current=true;setSaving(true);setError("");
    try {await personalClient().collection.attachIllustration(note.id,result.version,result.id,result.image);setResult(null);onSaved();}
    catch {setError("personal_image_save_failed");}
    finally {applying.current=false;setSaving(false);}
  }
  return <Panel>
    <AppText variant="heading">{t("personal_image_title")}</AppText>
    <AppText muted>{t(movie ? "personal_image_movie_help" : "personal_image_help")}</AppText>
    {existing && existingMime ? <PrivateImage asset={{type:"image",asset_id:existing.id,mime_type:existingMime}}/> : null}
    {!movie ? <>
      <FormField label={t("image_style")} hint={t("personal_image_style_hint")} placeholder={t("personal_image_style_example")}
        value={style} onChangeText={v=>{setStyle(v);setResult(null);}} multiline maxLength={4000} editable={!busy && !saving}/>
      <AppButton secondary label={t("personal_ai_settings")} disabled={busy || saving} onPress={()=>router.push("/settings/openai")}/>
      <AppButton label={t(result ? "personal_image_regenerate" : "personal_image_generate")} loading={busy}
        disabled={busy || saving || !style.trim() || !note.fields.meaning_en?.trim()} onPress={()=>void generate()}/>
      {busy ? <><AppText accessibilityLiveRegion="polite">{t(stage ? "personal_image_reviewing" : "personal_image_generating")}</AppText>
        <AppButton secondary label={t("personal_ai_cancel")} onPress={()=>controller.current?.abort()}/></> : null}
      {result ? <>
        <AppText>{t("personal_image_preview")}</AppText>
        <Image source={{uri:result.preview}} style={{width:"100%",aspectRatio:1,borderRadius:12}} resizeMode="contain" accessibilityLabel={t("personal_image_preview")}/>
        <AppButton label={t("personal_image_save")} loading={saving} disabled={saving || busy} onPress={()=>void save()}/>
      </> : null}
      {error ? <AppText accessibilityRole="alert">{t(error)}</AppText> : null}
    </> : null}
  </Panel>;
}
