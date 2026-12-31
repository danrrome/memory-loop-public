import { useEffect, useRef, useState } from "react";
import { meaningImage } from "./meaning-images";
import { Image, View } from "react-native";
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
import { imageDataUrl } from "./ai-assistant";
import { generatePersonalIllustration, imageErrorMessage, imageRequirement, type PersonalIllustration } from "./image-generation";
import type { MessageKey } from "../locales/messages";
import { IllustrationSources } from "../notes/IllustrationSources";

/** Generate, inspect, then explicitly attach. The current image is never
 * replaced by a loading placeholder or by an unreviewed provider response. */
export function PersonalImagePanel({ note, onSaved, senseIndex }: { note: Note; senseIndex?:number; onSaved(): void }) {
  const t = useMessages(), router = useRouter(), decks = useDecks();
  const [style,setStyle] = useState(""), [busy,setBusy] = useState(false), [stage,setStage] = useState(false);
  const [saving,setSaving] = useState(false), [error,setError] = useState<MessageKey | "">("");
  const [styles,setStyles] = useState<string[]>([]), [savingStyle,setSavingStyle] = useState(false);
  const [result,setResult] = useState<{id:string;version:number;image:PersonalIllustration;preview:string}|null>(null);
  const controller = useRef<AbortController|null>(null), applying = useRef(false);
  const [existingMime,setExistingMime] = useState("");
  const sense=senseIndex===undefined ? undefined : note.meanings?.[senseIndex];
  const fields=sense ? {...note.fields,...sense,meaning_en:sense.meaning_en || sense.meaning_ru} : note.fields;
  const existing=meaningImage(note,senseIndex);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{setResult(null);setStyle("");setStyles([]);setError("");},[note.id]);
  useEffect(()=>{
    let live=true;setExistingMime("");
    void personalClient().collection.illustrationPreferences(existing?.id).then(value=>{
      if(live){setExistingMime(value.mime);setStyles(value.styles);setStyle(current=>current || value.style);}
    }).catch(()=>{});
    return()=>{live=false;};
  },[note.id,existing?.id]);
  const movie = decks.items.some(d=>d.id===note.deck_id && /(?:^|::)movies(?:$|::)/i.test(d.path));
  if ((senseIndex!==undefined && !sense) || note.note_type !== "english_context") return null;
  const requirement = imageRequirement(fields.meaning_en, style);
  async function generate() {
    if (requirement || movie || controller.current || busy || saving || applying.current) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true);setStage(false);setError("");setResult(null);
    try {
      const apiKey = await readPersonalOpenAIKey(); if (!apiKey) throw Error("PERSONAL_KEY_REQUIRED");
      const image = await generatePersonalIllustration(fields,style,{apiKey,signal:abort.signal},()=>{if(!abort.signal.aborted)setStage(true);});
      if (!abort.signal.aborted) setResult({id:randomUUID(),version:note.version,image,preview:imageDataUrl(image.bytes,image.mime || "image/png")});
    } catch (e) {
      if (!abort.signal.aborted) setError(imageErrorMessage(e));
    } finally {controller.current=null;setBusy(false);}
  }
  async function save() {
    if (!result || applying.current) return;
    applying.current=true;setSaving(true);setError("");
    try {await personalClient().collection.attachIllustration(note.id,result.version,result.id,result.image,senseIndex);setResult(null);onSaved();}
    catch {setError("personal_image_save_failed");}
    finally {applying.current=false;setSaving(false);}
  }
  /** Selection is immediate in the field. Only its metadata is queued for
   * durable saving; no image request or note attachment happens here. */
  async function saveStyle(value: string, choose = false) {
    if (applying.current || busy || saving || !value.trim()) return;
    applying.current=true;setSavingStyle(true);setError("");
    if (choose) { setStyle(value);setResult(null); }
    try {
      const saved = await personalClient().collection.saveIllustrationStyle(value);
      setStyles(saved);setStyle(value.trim());
    } catch { setError("personal_image_style_save_failed"); }
    finally { applying.current=false;setSavingStyle(false); }
  }
  return <Panel>
    <AppText variant="heading">{t("personal_image_title")}</AppText>
    <AppText muted>{t(movie ? "personal_image_movie_help" : "personal_image_help")}</AppText>
    {note.meanings?.length ? <><AppText>{fields.meaning_ru}</AppText><AppText muted>{fields.sentence}</AppText></> : null}
    {existing && existingMime ? <PrivateImage asset={{type:"image",asset_id:existing.id,mime_type:existingMime}}/> : null}
    {!movie ? <>
      <FormField label={t("image_style")} hint={t("personal_image_style_hint")} placeholder={t("personal_image_style_example")}
        value={style} onChangeText={v=>{setStyle(v);setResult(null);setError("");}} multiline maxLength={4000} editable={!busy && !saving && !savingStyle}/>
      <AppButton secondary compact label={t("personal_image_style_save")} loading={savingStyle}
        disabled={busy || saving || savingStyle || !style.trim()} onPress={()=>void saveStyle(style)}/>
      {styles.length ? <>
        <AppText muted>{t("personal_image_saved_styles")}</AppText>
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
          {styles.map(value=><View key={value} style={{maxWidth:"100%"}}>
            <AppButton compact secondary={value!==style.trim()} label={value}
              disabled={busy || saving || savingStyle} onPress={()=>void saveStyle(value,true)}/>
          </View>)}
        </View>
      </> : null}
      <AppButton secondary label={t("personal_ai_settings")} disabled={busy || saving || savingStyle} onPress={()=>router.push("/settings/openai")}/>
      {requirement ? <AppText muted accessibilityLiveRegion="polite">{t(requirement)}</AppText> : null}
      <AppButton label={t(result ? "personal_image_regenerate" : "personal_image_generate")} loading={busy}
        disabled={busy || saving || savingStyle || !!requirement} onPress={()=>void generate()}/>
      {busy ? <><AppText accessibilityLiveRegion="polite">{t(stage ? "personal_image_reviewing" : "personal_image_generating")}</AppText>
        <AppButton secondary label={t("personal_ai_cancel")} onPress={()=>controller.current?.abort()}/></> : null}
      {result ? <>
        <AppText>{t("personal_image_preview")}</AppText>
        <Image source={{uri:result.preview}} style={{width:"100%",aspectRatio:1,borderRadius:12}} resizeMode="contain" accessibilityLabel={t("personal_image_preview")}/>
        <IllustrationSources sources={result.image.sources}/>
        <AppButton label={t("personal_image_save")} loading={saving} disabled={saving || busy || savingStyle} onPress={()=>void save()}/>
      </> : null}
      {error ? <AppText accessibilityRole="alert">{t(error)}</AppText> : null}
    </> : null}
  </Panel>;
}
