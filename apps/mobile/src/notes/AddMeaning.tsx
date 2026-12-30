import { useState } from "react";
import { useMessages } from "../product/i18n";
import { useMutation } from "../product/useMutation";
import { Panel } from "../ui/Panel";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { FormField } from "../ui/FormField";
import { isNote, notePath, type Note } from "./types";

// Adding a sense is a versioned edit. An ambiguous response is retried
// with the same key and cannot create a second copy of the typing card.
export function AddMeaning({note,afterSave}:{note:Note;afterSave:()=>void}) {
  const t=useMessages(), save=useMutation(isNote);
  const [open,setOpen]=useState(false),[ru,setRu]=useState(""),[example,setExample]=useState("");
  if(!open)return <AppButton secondary label={t("sense_add")} onPress={()=>setOpen(true)}/>;
  async function add(){
    const result=await save.save("PATCH",notePath(note.id),{
      expected_version:note.version,add_meaning:{ru:ru.trim(),example:example.trim()},
    });
    if (result) {setOpen(false);setRu("");setExample("");afterSave();}
  }
  return <Panel>
    <AppText muted variant="caption">{t("sense_help")}</AppText>
    <FormField label={t("sense_label")} value={ru} onChangeText={setRu} maxLength={512} editable={!save.locked}/>
    <FormField label={t("sentence_20aae8")} value={example} onChangeText={setExample} maxLength={420} editable={!save.locked} multiline/>
    {save.error && <AppText accessibilityRole="alert">{t("sense_invalid")}</AppText>}
    <AppButton label={t("save_945c93")} disabled={!ru.trim()||!example.trim()} loading={save.busy} onPress={()=>void add()}/>
    <AppButton secondary label={t("rollback_cancel")} disabled={save.locked} onPress={()=>setOpen(false)}/>
  </Panel>;
}
