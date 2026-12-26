import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { personalClient } from "../personal/runtime";
import { studyGroup, type StudyProgress } from "../personal/study-progress";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import type { StudyCard } from "./types";

const groups = {
  due: { label: "review_c8da49", color: colors.review },
  learn: { label: "learn_8ca3fa", color: colors.learn },
  new: { label: "new_33db87", color: colors.new },
} as const;

// A new day or category gets its own fill. Only changes within the same
// category animate, so switching from review to new never runs backwards.
function Fill({ fraction, color }: { fraction: number; color: string }) {
  const value = useRef(new Animated.Value(fraction)).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (mounted) setReduceMotion(enabled);
    }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => { mounted = false; listener.remove(); };
  }, []);
  useEffect(() => {
    if (reduceMotion) { value.setValue(fraction); return; }
    const transition = Animated.timing(value, {
      toValue: fraction, duration: 220, useNativeDriver: false, isInteraction: false,
    });
    transition.start();
    return () => transition.stop();
  }, [fraction, reduceMotion, value]);
  return <Animated.View style={{ height: 5, borderRadius: 3, backgroundColor: color,
    width: value.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"], extrapolate: "clamp" }) }} />;
}

export function StudyProgressBar({ deckId, childrenIncluded, state, answered, pending }: {
  deckId: string; childrenIncluded: boolean; state: StudyCard["state"]; answered: number; pending: boolean;
}) {
  const t = useMessages();
  const [snapshot, setSnapshot] = useState<StudyProgress | null>(null);
  const group = studyGroup(state);
  const { label, color } = groups[group];

  // The prepared question can appear before the previous write finishes.
  // Keep the last verified counts until confirmation, then read today's
  // events. Neither showing an answer nor editing the note earns credit.
  useFocusEffect(useCallback(() => {
    if (pending) return;
    let focused = true, request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const current = ++request;
      clearTimeout(timer);
      try {
        const progress = await personalClient().collection.studyProgress({
          deck_id: deckId, include_children: childrenIncluded,
        });
        if (!focused || current !== request) return;
        setSnapshot(progress);
        // The profile's next midnight may be 23 or 25 hours away.
        timer = setTimeout(() => void refresh(), Math.max(1000, progress.until - Date.now() + 50));
      } catch {
        // A missing indicator must never prevent study or invent a grade.
        if (focused && current === request) setSnapshot(null);
      }
    }
    void refresh();
    const subscription = AppState.addEventListener("change", next => {
      if (next === "active") void refresh();
    });
    return () => { focused = false; clearTimeout(timer); subscription.remove(); };
  }, [deckId, childrenIncluded, answered, pending]));

  const count = snapshot?.[group];
  return <View testID="study-progress" style={{ paddingHorizontal: 14, paddingTop: 8, gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <AppText style={{ color, fontSize: 14, lineHeight: 20, fontWeight: "600" }}>{t(label)}</AppText>
      {count ? <AppText style={{ fontSize: 16, lineHeight: 20, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {t.number(count.done)}<AppText muted variant="caption"> / {t.number(count.total)}</AppText>
      </AppText> : null}
    </View>
    <View accessible accessibilityRole="progressbar" accessibilityLabel={t(label)}
      aria-valuemin={0} aria-valuemax={count?.total || undefined} aria-valuenow={count?.done}
      style={{ height: 5, borderRadius: 3, backgroundColor: colors.line, overflow: "hidden" }}>
      {snapshot && count?.total ? <Fill key={snapshot.day + group} fraction={count.done / count.total} color={color} /> : null}
    </View>
  </View>;
}
