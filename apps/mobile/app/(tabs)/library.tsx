import {inactiveLabel} from "../../src/notes/batch-types";
import { useState, useRef, useCallback } from "react";
import { useRouter, useFocusEffect } from "expo-router";
import { FlatList, View, Pressable } from "react-native";
import { useMessages, failureText } from "../../src/product/i18n";
import { useDecks } from "../../src/product/DecksProvider";
import { Screen } from "../../src/ui/Screen";
import { FormField } from "../../src/ui/FormField";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { colors } from "../../src/ui/theme";
import { Choices } from "../../src/ui/Choices";
import { DeckPicker } from "../../src/notes/DeckPicker";
import { useBrowser } from "../../src/notes/useBrowser";
import { templateLabel } from "../../src/notes/types";
import { isPersonal } from "../../src/personal/edition";
export default function Library() {
  const t = useMessages(),
    router = useRouter(),
    decks = useDecks(),
    [q, setQ] = useState(""),
    [deck, setDeck] = useState(""),
    [children, setChildren] = useState(true),
    remote = useBrowser({ q, deck_id: deck, include_children: children });
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  useFocusEffect(useCallback(() => { openingRef.current = false; setOpening(false); }, []));
  const openAdd = () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    requestAnimationFrame(() => router.push("/notes/new"));
  };
  const states = {
    new: t("new_05c8dd"),
    learning: t("learning_03a411"),
    review: t("review_c8da49"),
    relearning: t("relearning_ff6af0"),
  };
  return (
    <Screen compact title={t("cards_30c92f")} scroll={false} actions={<AppButton compact secondary testID="header-add-word" label={t(isPersonal ? "create_card" : "add_word_788534")} loading={opening} onPress={openAdd}/>}>
      <FlatList
        testID="browser-list"
        data={remote.page?.items || []}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 16 }}
        ListHeaderComponent={
          <View style={{ gap: 10, paddingBottom:12 }}>
            {isPersonal ? <AppButton compact secondary label={t("image_replacements")}
              onPress={() => router.push("/notes/replacements")} /> : null}
            <FormField
              label={t("search_cb19c5")}
              placeholder={t("word_meaning_or_usage_e87804")}
              value={q}
              onChangeText={setQ}
              maxLength={512}
              autoCorrect={false}
              returnKeyType="search"
            />
            <DeckPicker allowAll value={deck} onChange={setDeck} />
            {deck ? (
              <Choices
                label={t("search_scope_d97bd0")}
                selected={[children ? "branch" : "deck"]}
                onChange={(v) => setChildren(v === "branch")}
                options={[
                  { value: "branch", label: t("whole_branch_2f47b1") },
                  {
                    value: "deck",
                    label: t("this_deck_only_d93d68"),
                  },
                ]}
              />
            ) : null}
            {remote.error ? (
              <AppText>{failureText(remote.error, t)}</AppText>
            ) : null}
            {remote.busy ? (
              <AppText muted>{t("searching_144716")}</AppText>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable testID={"browser-card-"+item.id} accessibilityRole="button" onPress={()=>router.push({pathname:'/notes/[id]',params:{id:item.note_id}})} style={({pressed})=>({paddingHorizontal:12,paddingVertical:13,minHeight:64,borderBottomWidth:1,borderBottomColor:colors.line,backgroundColor:item.inactive_reason?'#3a1627':pressed?colors.surfaceMuted:colors.surface,flexDirection:'row',alignItems:'center',gap:12})}>
            <View style={{flex:1,minWidth:0}}><AppText numberOfLines={1} style={{fontSize:17,fontWeight:'600'}}>{item.word}</AppText>
            {item.study_meaning ? <AppText muted variant="caption" numberOfLines={2}>{item.study_meaning}</AppText> : null}
            <AppText muted numberOfLines={1} style={{fontSize:11,lineHeight:18}}>{decks.items.find(d=>d.id===item.deck_id)?.path.replaceAll('::',' › ')}</AppText>{item.inactive_reason?<AppText numberOfLines={2} style={{fontSize:11,lineHeight:15,color:colors.danger}}>{inactiveLabel(item.inactive_reason,t.language==='en')}</AppText>:null}</View>
            <View style={{alignItems:'flex-end',gap:2}}><AppText style={{fontSize:11,color:colors.accent}}>{templateLabel(item.template_ord)}{item.automaticity!==undefined?" · "+item.automaticity+"/10":""}</AppText>
            <AppText style={{fontSize:11,color:item.inactive_reason?colors.danger:item.state==='new'?colors.new:item.state==='review'?colors.review:colors.learn}}>{item.inactive_reason?t("inactive_card"):states[item.state]}</AppText></View>
          </Pressable>
        )}
        ListEmptyComponent={
          !remote.busy && !remote.error ? (
            <AppText>
              {q
                ? t("nothing_found_626686")
                : t("no_cards_in_this_scope_yet_5b686e")}
            </AppText>
          ) : null
        }
        ListFooterComponent={
          remote.page?.next_cursor ? (
            <AppButton
              secondary
              label={t("load_more_cde9f6")}
              loading={remote.loadingMore}
              onPress={() => void remote.more()}
            />
          ) : null
        }
      />
    </Screen>
  );
}
