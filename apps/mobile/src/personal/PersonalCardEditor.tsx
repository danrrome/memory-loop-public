import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, BackHandler, View } from "react-native";
import { useRouter } from "expo-router";
import { Screen } from "../ui/Screen";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { NoteFields } from "../notes/NoteFields";
import { editorDraft, editedFields } from "../notes/draft";
import { isNote, notePath, type Note } from "../notes/types";
import { studyChanges } from "../study/card-edit";
import { PrivateAudio } from "../cards/PrivateAudio";
import { PrivateImage } from "../cards/PrivateImage";
import { useDecks } from "../product/DecksProvider";
import { useMessages, failureText } from "../product/i18n";
import { useMutation } from "../product/useMutation";
import { personalClient } from "./runtime";
import type { ReadyCard } from "./card-creation";
import { localTyping } from "./presentation";

// Generated content stays in the screen until the learner confirms it.
// An existing card uses the same fields but retains its ID and schedule.
export function PersonalCardEditor(props: {ready:ReadyCard} | {note:Note}) {
  const ready="ready" in props ? props.ready : undefined;
  const stored="note" in props ? props.note : undefined;
  const t=useMessages(), router=useRouter(), decks=useDecks(), mutation=useMutation(isNote);
  const note=useMemo<Note>(()=>stored || {
    id:ready!.id, deck_id:ready!.input.deckId, note_type:"english_context",version:1,
    fields:ready!.suggestion.canonical, display_fields:ready!.suggestion.fields,media:[],
  },[ready,stored]);
  const baseline=useMemo(()=>editorDraft(note),[note]);
  const [draft,setDraft]=useState(baseline), [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(false);
  const [meanings,setMeanings]=useState(note.meanings || []);
  const patches=meanings.map((entry,index)=>{
    const old=note.meanings![index];
    return editedFields(old,entry,Object.keys(old));
  });
  const active=useRef(false), mounted=useRef(true);
  const {changes,issue}=studyChanges(note,baseline,draft);
  const changed=Object.keys(changes).length>0 || patches.some(p=>Object.keys(p).length>0);
  const invalid=issue || (ready && (!draft.meaning_ru.trim() || !draft.meaning_en.trim() ||
    !localTyping({...note.fields,...changes}).promptHtml) ? "editor_example_error" : null);
  const locked=busy || retry || mutation.locked;
  const close=()=>router.canGoBack()?router.back():router.replace("/(tabs)/library");
  const discard=()=>{
    if(active.current)return;
    if(!ready && !changed)return close();
    Alert.alert(t("editor_discard"), t("editor_discard_help"),[
      {text:t("editor_stay"),style:"cancel"},
      {text:t("editor_leave"),style:"destructive",onPress:close},
    ]);
  };
  useEffect(()=>{ mounted.current=true;return ()=>{mounted.current=false;}; },[]);
  useEffect(()=>{
    const sub=BackHandler.addEventListener("hardwareBackPress",()=>{
      if(!ready && !changed && !active.current)return false;
      discard();return true;
    });
    return ()=>sub.remove();
  });
  async function save(){
    if(active.current || invalid)return;
    if(stored && !changed)return close();
    active.current=true;setBusy(true);
    try {
      if(ready) await personalClient().collection.saveCreatedCard(ready,changes);
      else if(!await mutation.save("PATCH",notePath(note.id),{expected_version:note.version,
        ...(Object.keys(changes).length?{fields:changes}:{}),...(patches.length?{meanings:patches}:{})}))return;
      void decks.refresh();
      if(mounted.current)close();
    } catch {
      // Keep edits and IDs fixed until a lost save confirmation is resolved.
      if(mounted.current)setRetry(true);
    } finally {
      active.current=false;
      if(mounted.current)setBusy(false);
    }
  }
  const image=ready ? {id:ready.imageId,mime:ready.image.mime || "image/png"} : stored?.editorMedia?.image;
  const audio=ready ? {id:ready.audioId,mime:"audio/wav"} : stored?.editorMedia?.audio;
  return <Screen compact bottomInset keyboardAware title={t("editor_card")}
    actions={stored ? <AppButton compact secondary label={t("editor_actions")} disabled={locked || changed}
      onPress={()=>router.push({pathname:"/notes/[id]",params:{id:note.id,from:"actions"}})}/> : undefined}
    footer={<View style={{gap:6}}>
      {invalid ? <AppText variant="caption" accessibilityRole="alert">{t(invalid)}</AppText> : null}
      {retry ? <AppText accessibilityRole="alert">{t("create_save_error")}</AppText> : null}
      {mutation.error ? <AppText accessibilityRole="alert">{failureText(mutation.error,t,mutation.uncertain)}</AppText> : null}
      <AppButton testID="save-card-editor" label={t(retry || mutation.uncertain ? "retry_save_5f573a":"save_945c93")}
        onPress={()=>void save()} loading={busy} disabled={!!invalid || busy}/>
    </View>}>
    {image || audio ? <View style={{alignItems:"center",gap:10}}>
      {image ? <View style={{width:180}}>
        <PrivateImage preview={ready?.image.bytes} asset={{type:"image",asset_id:image.id,mime_type:image.mime}}/>
      </View> : null}
      {audio ? <PrivateAudio preview={ready?.audio} asset={{type:"audio",label:"word",asset_id:audio.id,mime_type:audio.mime}}/> : null}
      {ready ? <AppText muted variant="caption">{t("editor_voice")}</AppText> : null}
    </View> : null}
    <NoteFields keys={["word","transcription"]} value={draft} onChange={setDraft} disabled={locked}/>
    {meanings.length ? <AppText variant="heading">{t("sense_label")} 1</AppText> : null}
    <NoteFields keys={["meaning_ru","sentence","meaning_en"]} value={draft} onChange={setDraft} disabled={locked}/>
    {meanings.map((entry,index)=><View key={index} style={{gap:14}}>
      <AppText variant="heading">{t("sense_label")} {index+2}</AppText>
      {stored?.editorMedia?.meanings?.[index] ? <View style={{alignSelf:"center",width:180}}>
        <PrivateImage asset={{type:"image",asset_id:stored.editorMedia.meanings[index].id,mime_type:stored.editorMedia.meanings[index].mime}}/>
      </View> : null}
      {stored && decks.items.some(d=>d.id===note.deck_id && !/(?:^|::)movies(?:$|::)/i.test(d.path)) ?
        <AppButton compact secondary label={t("sense_image")} disabled={locked || changed}
          onPress={()=>router.push({pathname:"/notes/[id]",params:{id:note.id,from:"actions",sense:String(index)}})}/> : null}
      <NoteFields keys={Object.keys(entry)} value={entry} disabled={locked}
        onChange={value=>setMeanings(all=>all.map((item,i)=>i===index?value:item))}/>
    </View>)}
    {ready && (changes.word || changes.transcription || changes.sentence) ?
      <AppText muted>{t("editor_keeps_media")}</AppText> : null}
    <NoteFields keys={["HintEN","synonyms","extra","source"]} value={draft} onChange={setDraft} disabled={locked}/>
    <AppButton secondary label={t("editor_cancel")} onPress={discard} disabled={busy}/>
  </Screen>;
}
