import { useCallback, useRef, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { isPersonal } from "../../src/personal/edition";
import { personalClient } from "../../src/personal/runtime";
import type { ReplacementItem } from "../../src/personal/image-replacements";
import { useMessages } from "../../src/product/i18n";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Screen } from "../../src/ui/Screen";
import { colors } from "../../src/ui/theme";

// A direct link in Service must not open the on-device collection.
export default function Replacements() {
  return isPersonal ? <PersonalReplacements /> : <Redirect href="/(tabs)/library" />;
}

function PersonalReplacements() {
  const router = useRouter(), t = useMessages();
  const [items, setItems] = useState<ReplacementItem[] | null>(null);
  const [error, setError] = useState<"image_list_error" | "image_mark_error" | null>(null);
  const [removing, setRemoving] = useState("");
  const [reload, setReload] = useState(0);
  const locked = useRef(false);

  // The note editor can change or delete a picture. Recheck on return,
  // including Android's hardware Back, without holding decoded media here.
  useFocusEffect(useCallback(() => {
    let focused = true;
    setError(null);
    void personalClient().collection.imageReplacements().then(rows => {
      if (focused) setItems(rows);
    }).catch(() => {
      if (focused) { setItems(null); setError("image_list_error"); }
    });
    return () => { focused = false; };
  }, [reload]));

  async function unmark(item: ReplacementItem) {
    if (locked.current) return;
    locked.current = true;
    setRemoving(item.noteId);
    try {
      await personalClient().collection.setImageMark(item.noteId, item.assetId, false);
      setItems(rows => rows?.filter(row => row.noteId !== item.noteId || row.assetId !== item.assetId) ?? null);
      setError(null);
    } catch {
      setError("image_mark_error");
    } finally {
      locked.current = false;
      setRemoving("");
    }
  }

  return <Screen compact bottomInset scroll={false} title={t("image_replacements")}
    actions={<AppButton secondary compact label={t("cards_30c92f")}
      onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/library")} />}>
    {error ? <View style={{ gap: 8 }}>
      <AppText accessibilityRole="alert">{t(error)}</AppText>
      <AppButton secondary label={t("refresh_6c317d")} onPress={() => setReload(n => n + 1)} />
    </View> : null}
    <FlatList
      data={items}
      keyExtractor={item => item.noteId+":"+item.assetId}
      ListHeaderComponent={items?.length ? <AppText muted style={{ paddingBottom: 12 }}>
        {t("image_list_hint")}
      </AppText> : null}
      ListEmptyComponent={!error ? <AppText muted>{t(items ? "image_list_empty" : "searching_144716")}</AppText> : null}
      renderItem={({ item }) => (
        <View style={{ backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line,
          paddingHorizontal: 12, paddingBottom: 10 }}>
          <Pressable accessibilityRole="button" disabled={!!removing}
            onPress={() => router.push({ pathname: "/notes/[id]", params: { id: item.noteId, from: "replacements", ...(item.senseIndex===undefined ? {}:{sense:String(item.senseIndex)}) } })}
            style={({ pressed }) => ({ gap: 4, paddingVertical: 12, opacity: pressed ? 0.7 : 1 })}>
            <AppText style={{ color: colors.accent, fontSize: 18, fontWeight: "600" }}>{item.word} ›</AppText>
            {item.sentence ? <AppText numberOfLines={3}>{item.sentence}</AppText> : null}
            <AppText muted variant="caption">{item.path.replaceAll("::", " › ")}</AppText>
          </Pressable>
          <View style={{ alignSelf: "flex-start" }}>
            <AppButton secondary compact label={t("image_unmark")} loading={removing === item.noteId}
              disabled={!!removing} onPress={() => void unmark(item)} />
          </View>
        </View>
      )}
    />
  </Screen>;
}
