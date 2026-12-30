import { toRomaji } from "wanakana";
import { textContent } from "./RichContent";
import { useRomajiPreference } from "./romaji-preference";
import { Switch } from "react-native";
import { ShowRomaji } from "./LanguageContext";
import { CardLanguage } from "./LanguageContext";
import { AppText } from "../ui/AppText";
import { useMessages } from "../product/i18n";
import { View } from "react-native";
import { Panel } from "../ui/Panel";
import { RichContent } from "./RichContent";
import { spacing, colors } from "../ui/theme";
import type { CardSide } from "./types";
import { cardTextPadding } from "./card-text-padding";
export function CardContainer({
  side,
  fontSize = 18,
  noteType = "english_context",
  templateLabel, automaticity,
}: {
  side: CardSide;
  fontSize?: number;
  noteType?: "english_context" | "japanese_kiku" | "japanese_kana";
  templateLabel?: string;
  automaticity?: number;
}) {
  const t = useMessages(), [romaji, setRomaji] = useRomajiPreference();
  const labels = {
    pitch: t("pitch_accent_2eb7cf"),
    kanji: t("kanji_5df2de"),
    related: t("related_words_0d2911"),
    frequency: t("source_frequency_rank_21d4b4"),
    meaning:
      noteType === "english_context"
        ? t("english_meaning_714894")
        : t("meaning_47c9d5"),
    translation: t("translation_e41fa9"),
    context: t("context_42f40c"),
    usage: t("usage_and_notes_b1d5d5"),
    synonyms: t("synonyms_bae665"),
    source: t("source_857973"),
    notes: t("notes_b9e722"),
    reading: t("reading_4650e7"),
  };
  return (
    <ShowRomaji.Provider value={romaji}><Panel style={{padding:0,overflow:'hidden',backgroundColor:'#1e1e2e',gap:0}}>
      {templateLabel ? <View style={{backgroundColor:colors.surfaceMuted,borderBottomWidth:1,borderBottomColor:colors.line,
        minHeight:44,paddingLeft:14,paddingRight:automaticity===undefined?14:94,flexDirection:"row",alignItems:"center",gap:6}}>
        <AppText muted numberOfLines={1} adjustsFontSizeToFit style={{flex:1,fontSize:11,letterSpacing:1}}>{templateLabel}</AppText>
        {automaticity!==undefined ? <AppText testID="card-score" style={{fontSize:14,fontWeight:"600",color:automaticity?colors.accent:colors.muted}}>{automaticity}/10</AppText> : null}
      </View> : null}
      {noteType !== "english_context" ? <View style={{flexDirection:"row",alignItems:"center",justifyContent:"flex-end",paddingHorizontal:18}}><AppText muted variant="caption">{t("show_romaji")}</AppText><Switch accessibilityLabel={t("show_romaji")} value={romaji} onValueChange={setRomaji}/></View> : null}
      <View testID="card-content" style={{ gap: 14, minWidth: 0, padding:18 }}>
        {side.blocks.map((block, i) => (
          <View
            key={i}
            style={{
              gap: block.role === "pronunciation" ? 6 : 8,
              ...(["hint", "meaning", "translation", "usage", "notes"].includes(block.role)
                ? {
                    backgroundColor: ['hint','meaning'].includes(block.role) ? '#1e3b2e' : '#29243e',
                    borderRadius: 7,
                    padding: 12,
                  }
                : {}),
              ...(block.role==='context'?{borderLeftWidth:4,borderLeftColor:colors.accent,padding:12,backgroundColor:'#26263c'}:{}),
              ...cardTextPadding(side.blocks, i),
            }}
          >
            {['usage','notes','synonyms','source','kanji','related','pitch','frequency'].includes(block.role) && block.role in labels ? (
              <AppText muted variant="caption">
                {labels[block.role as keyof typeof labels]}
              </AppText>
            ) : null}
            {romaji && noteType !== "english_context" && block.role === "reading" ? <AppText muted style={{textAlign:"center"}}>{toRomaji(textContent(block.nodes),{upcaseKatakana:false})}</AppText> : null}
            <CardLanguage.Provider
              value={noteType === "english_context" ? "en" : "ja"}
            >
              <RichContent
                nodes={block.nodes}
                exampleTarget={noteType === "english_context" && block.role === "context"}
                fontSize={
                  ["prompt", "word"].includes(block.role)
                    ? fontSize + 14
                    : block.role === "pronunciation" ? 13 : fontSize
                }
                textStyle={['word','prompt'].includes(block.role)?{textAlign:'center',color:colors.accent,fontWeight:'600'}:['transcription','reading'].includes(block.role)?{textAlign:'center',color:colors.transcription}:block.role==='translation'?{fontStyle:'italic'}:
                  block.role==='pronunciation'?{fontSize:13,lineHeight:20,fontWeight:'400',color:colors.muted,textAlign:'center'}:undefined}
              />
            </CardLanguage.Provider>
          </View>
        ))}
      </View>
    </Panel></ShowRomaji.Provider>
  );
}
