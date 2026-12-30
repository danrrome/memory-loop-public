import type { MessageKey } from "../locales/messages";
import { View, Pressable } from "react-native";
import { isPersonal } from "../personal/edition";
import { AppText } from '../ui/AppText';
import { colors } from '../ui/theme';
import { useMessages } from "../product/i18n";
import type { Grade, GradeOption } from "./types";
export function intervalLabel(seconds: number, t: (key: MessageKey) => string) {
  if (seconds < 60) return t("1_min_fc0e40");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} ${t("min_b94c40")}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${t("h_8aa629")}`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} ${t("d_c5904d")}`;
  if (days < 365) return `${Math.round(days / 30)} ${t("mo_413c06")}`;
  return `${Math.round(days / 365)} ${t("y_dd7558")}`;
}
export function GradeButtons({
  options,
  onGrade,
  disabled = false,
}: {
  options: GradeOption[];
  onGrade: (rating: Grade) => void;
  disabled?: boolean;
}) {
  const t = useMessages(),
    names = {
      1: t("again_cdb264"),
      3: t(isPersonal ? "score_good" : "good_25f2d4"),
      4: t(isPersonal ? "score_easy" : "easy_eaefcd"),
    };
  return (
    <View style={{ gap: 8, flexDirection:'row' }}>
      {options.map((option) => (
        <Pressable
          key={option.rating}
          accessibilityRole="button"
          disabled={disabled}
          accessibilityLabel={names[option.rating]}
          style={{flex:1,minHeight:68,padding:8,borderRadius:14,borderWidth:1,borderColor:option.rating===1?colors.danger:option.rating===3?colors.learn:colors.review,alignItems:'center',justifyContent:'center',gap:2,opacity:disabled?0.5:1}}
          onPress={() => onGrade(option.rating)}
        ><AppText style={{color:option.rating===1?colors.danger:option.rating===3?colors.learn:colors.review,fontWeight:'600',fontSize:15}}>{names[option.rating]}</AppText>
        <AppText muted style={{fontSize:11}}>{option.interval_seconds!==undefined?intervalLabel(option.interval_seconds,t):option.interval_label}</AppText></Pressable>
      ))}
    </View>
  );
}
