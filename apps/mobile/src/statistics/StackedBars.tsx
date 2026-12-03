import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { useMessages } from "../product/i18n";
import {
  bucketTotal,
  dateLabel,
  compactNumber,
  type Bucket,
} from "./chart-data";
export type Series = { key: string; label: string; color: string };
export function StackedBars({
  buckets,
  series,
  emptyText,
  alignEnd = false,
  testID,
}: {
  buckets: Bucket[];
  series: Series[];
  emptyText: string;
  alignEnd?: boolean;
  testID: string;
}) {
  const t = useMessages(),
    language = t("en_95fa81"),
    [selected, setSelected] = useState<number | null>(null),
    scroll = useRef<ScrollView>(null),
    maximum = Math.max(0, ...buckets.map(bucketTotal)),
    current = selected === null ? null : buckets[selected];
  useEffect(() => setSelected(null), [buckets]);
  const label = (b: Bucket) =>
    dateLabel(b.start, language, true) +
    (b.end !== b.start ? " — " + dateLabel(b.end, language, true) : "");
  return (
    <View testID={testID} style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {series.map((s) => (
          <View
            key={s.key}
            style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                backgroundColor: s.color,
              }}
            />
            <AppText muted variant="caption">
              {s.label}
            </AppText>
          </View>
        ))}
      </View>
      {maximum === 0 ? (
        <AppText muted>{emptyText}</AppText>
      ) : (
        <>
          <AppText muted variant="caption">
            {t("scale_to_222c44")} {maximum} ·{" "}
            {t("tap_a_bar_for_exact_values_1eac94")}
          </AppText>
          <ScrollView
            ref={scroll}
            horizontal
            showsHorizontalScrollIndicator
            onContentSizeChange={() => {
              if (alignEnd) scroll.current?.scrollToEnd({ animated: false });
            }}
            contentContainerStyle={{ gap: 6, paddingBottom: 8 }}
          >
            {buckets.map((bucket, index) => (
              <Pressable
                key={bucket.start}
                accessibilityRole="button"
                accessibilityLabel={
                  label(bucket) +
                  ": " +
                  series
                    .map((s) => s.label + " " + bucket.values[s.key])
                    .join(", ")
                }
                accessibilityState={{ selected: selected === index }}
                onPress={() => setSelected(index)}
                style={{
                  width: 48,
                  minHeight: 190,
                  padding: 3,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor:
                    selected === index ? colors.accent : "transparent",
                  justifyContent: "flex-end",
                  gap: 6,
                }}
              >
                <AppText variant="caption" style={{ textAlign: "center" }}>
                  {compactNumber(bucketTotal(bucket), language)}
                </AppText>
                <View
                  style={{ height: 120, justifyContent: "flex-end", gap: 0 }}
                >
                  {[...series].reverse().map((s) => (
                    <View
                      key={s.key}
                      style={{
                        height: (120 * bucket.values[s.key]) / maximum,
                        backgroundColor: s.color,
                        minHeight: bucket.values[s.key] > 0 ? 1 : 0,
                      }}
                    />
                  ))}
                </View>
                <AppText
                  muted
                  variant="caption"
                  style={{ fontSize: 10, lineHeight: 14, textAlign: "center" }}
                >
                  {dateLabel(bucket.start, language)}
                </AppText>
              </Pressable>
            ))}
          </ScrollView>
        </>
      )}
      {current ? (
        <View
          accessibilityLiveRegion="polite"
          style={{
            padding: 12,
            gap: 4,
            borderRadius: 12,
            backgroundColor: colors.surfaceMuted,
          }}
        >
          <AppText variant="caption">{label(current)}</AppText>
          {series.map((s) => (
            <AppText key={s.key} variant="caption">
              {s.label}: {current.values[s.key]}
            </AppText>
          ))}
        </View>
      ) : null}
    </View>
  );
}
