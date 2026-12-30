import { Choices } from "../ui/Choices";
import { AppText } from "../ui/AppText";
import { useMessages } from "./i18n";
import { useAuthSession } from "../auth/AuthSessionProvider";

export function TypingHints({value,onChange,disabled,global=false}:{
  value:boolean|null; onChange:(next:boolean|null)=>void; disabled:boolean; global?:boolean;
}) {
  const t=useMessages();
  const profile=useAuthSession().profile;
  const masterOff=!global && profile?.typing_hints===false;
  return <>
    <Choices label={t("typing_hints_title")}
      options={[
        ...(global?[]:[{value:"auto",label:t("typing_hints_inherit")}]),
        {value:"yes",label:t("typing_hints_on")},{value:"no",label:t("typing_hints_off")},
      ]}
      selected={[value===null?"auto":value?"yes":"no"]}
      onChange={v=>onChange(v==="auto"?null:v==="yes")} disabled={disabled}/>
    <AppText muted variant="caption">{t(global?"typing_hints_all":masterOff?"typing_hints_global_off":"typing_hints_help")}</AppText>
  </>;
}
