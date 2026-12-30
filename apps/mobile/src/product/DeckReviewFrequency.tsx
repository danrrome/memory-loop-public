import { useAuthSession } from "../auth/AuthSessionProvider";
import { AppText } from "../ui/AppText";
import { Choices } from "../ui/Choices";
import { useMessages } from "./i18n";
import { reviewRetentionOptions } from "./preferences";

// null is a live link to the profile. It must stay distinct from explicitly
// choosing the same percentage, which should survive a later profile edit.
export function useFrequencyLabel() {
  const t = useMessages();
  const profile = useAuthSession().profile?.request_retention ?? 0.9;
  const percent = (target: number) => t.number(target, {style:"percent", maximumFractionDigits:1});
  return (value?: number | null) => value == null
    ? t("deck_review_default", {percent:percent(profile)}) : percent(value);
}

export function DeckReviewFrequency({value, onChange, disabled}: {
  value:number | null; onChange:(v:number | null)=>void; disabled:boolean;
}) {
  const t = useMessages(), label = useFrequencyLabel();
  return <>
    <Choices label={t("review_frequency_label")}
      options={[{value:"profile",label:label(null)},
        ...reviewRetentionOptions.map(v=>({value:String(v),label:label(v)}))]}
      selected={[value === null ? "profile" : String(value)]}
      onChange={v=>onChange(v === "profile" ? null : Number(v))}
      disabled={disabled} />
    <AppText muted variant="caption">{t("deck_review_help")}</AppText>
  </>;
}
