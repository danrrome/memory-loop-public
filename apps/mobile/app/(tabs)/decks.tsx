import { isPersonal } from "../../src/personal/edition";
import { useCallback, useState, useRef } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { deckTree } from "../../src/product/decks";
import { useFocusEffect, useRouter } from "expo-router";
import { useDecks } from "../../src/product/DecksProvider";
import { useMessages, failureText } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { EmptyState } from "../../src/ui/EmptyState";
import { colors } from "../../src/ui/theme";
export default function Decks() {
  const decks = useDecks(),
    t = useMessages(),
    router = useRouter();
  const [collapsed,setCollapsed] = useState<Set<string>>(new Set()), [tools,setTools] = useState(false);
  const [opening, setOpening] = useState(false);
  // The provider loads the initial page. Refresh only when returning.
  const firstFocus=useRef(true);
  const openingRef = useRef(false);
  const openAdd = () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    requestAnimationFrame(() => router.push("/notes/new"));
  };
  const rows = deckTree(decks.items).filter(row => ![...collapsed].some(path => row.deck.path.toLowerCase().startsWith(path + "::")));
  useFocusEffect(
    useCallback(() => {
      openingRef.current = false;
      setOpening(false);
      if (isPersonal && firstFocus.current) { firstFocus.current=false; return; }
      void decks.refresh();
    }, [decks.refresh]),
  );
  return (
    <Screen compact title={t("decks_a7f1e0")} actions={<View style={{flexDirection:'row',gap:4,alignItems:'center'}}>
      <AppButton compact secondary testID="header-add-word" label={t(isPersonal ? "create_card" : "add_word_788534")} loading={opening} onPress={openAdd}/>
      <Pressable accessibilityRole="button" accessibilityLabel={t("edit_deck_528d57")} hitSlop={4} style={({pressed})=>({minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center',opacity:pressed?0.5:1})} onPress={()=>setTools(!tools)}><AppText style={{color:colors.muted,fontSize:24}}>⋯</AppText></Pressable>
    </View>}>
      {tools ? <View style={{gap:8}}>
        <AppButton secondary label={t("create_deck_4d6a7d")} onPress={()=>router.push('/decks/create')}/>
        {!isPersonal ? <AppButton secondary label={t("starter_packs_3898f2")} onPress={()=>router.push('/starter')}/> : null}
        <AppButton secondary label={t("refresh_decks_34e3b7")} loading={decks.loading} onPress={()=>void decks.refresh()}/>
      </View> : null}
      {decks.error ? <AppText>{failureText(decks.error, t)}</AppText> : null}
      {decks.loaded && !decks.items.length ? (
        <EmptyState
          title={t("no_decks_yet_0327ee")}
          description={t("create_your_first_personal_deck_b2e2b3")}
        />
      ) : null}
      <View style={styles.columns}>
        <AppText muted variant="caption" style={{flex:1}}>{t("deck_10d836")}</AppText>
        {[t("new_33db87"),t("learn_8ca3fa"),t("due_28c990")].map(label=><AppText key={label} muted numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.columnLabel}>{label}</AppText>)}
        <View style={{width:32}}/>
      </View>
      <View style={styles.list}>
      {rows.map(({deck,depth,name,hasChildren})=><View key={deck.id} style={[styles.row,hasChildren&&styles.group]}>
        <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={()=>router.push({pathname:'/study',params:{deck_id:deck.id,include_children:'true'}})} style={styles.study}>
          <View style={[styles.name,{paddingLeft:Math.min(depth,4)*14}]}>
            {hasChildren ? <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel={name} accessibilityState={{expanded:!collapsed.has(deck.path.toLowerCase())}} onPress={event=>{event.stopPropagation();setCollapsed(old=>{const next=new Set(old),key=deck.path.toLowerCase();if(next.has(key))next.delete(key);else next.add(key);return next})}}><AppText muted style={{width:16,fontSize:13}}>{collapsed.has(deck.path.toLowerCase())?'▸':'▾'}</AppText></Pressable> : <AppText muted style={{width:16,fontSize:12}}>•</AppText>}
            <View style={{flex:1}}><AppText numberOfLines={1} style={{fontSize:16,fontWeight:hasChildren?'700':'500'}}>{name}</AppText>
            {!hasChildren ? <AppText muted style={{fontSize:11,lineHeight:16}}>{t("new_per_day_3439d2")}: {deck.daily_new_limit}</AppText> : null}</View>
          </View>
          {(['new','learn','due'] as const).map((key,index)=><AppText key={key} style={[styles.count,{color:[colors.new,colors.learn,colors.review][index]}]}>{deck.counters[key]}</AppText>)}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("edit_deck_528d57")+' '+name} style={styles.menu} onPress={()=>router.push({pathname:'/decks/[id]',params:{id:deck.id}})}><AppText muted>⋯</AppText></Pressable>
      </View>)}
      </View>
    </Screen>
  );
}

const styles=StyleSheet.create({
 columns:{flexDirection:'row',alignItems:'center',paddingHorizontal:10},columnLabel:{width:44,fontSize:10,textAlign:'center',color:colors.muted},
 list:{borderWidth:1,borderColor:colors.line,borderRadius:16,overflow:'hidden',backgroundColor:colors.surface},
 row:{flexDirection:'row',alignItems:'center',minHeight:66,borderBottomWidth:1,borderBottomColor:colors.line},group:{backgroundColor:'#211535'},
 study:{flex:1,flexDirection:'row',alignItems:'center',minHeight:66,paddingLeft:10},name:{flex:1,minWidth:0,flexDirection:'row',alignItems:'center',gap:3},
 count:{width:44,textAlign:'center',fontSize:16,fontWeight:'700'},menu:{width:32,minHeight:54,alignItems:'center',justifyContent:'center'},
});
