import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { useMessages } from "../product/i18n";
export type DonutSegment = {
  key: string;
  label: string;
  count: number;
  color: string;
};
export function Donut({
  segments,
  center,
  caption,
  testID,
}: {
  segments: DonutSegment[];
  center: string;
  caption: string;
  testID: string;
}) {
  const t = useMessages(),
    [selected, setSelected] = useState<string | null>(null),
    size = 184,
    radius = 72,
    circumference = 2 * Math.PI * radius,
    total = segments.reduce((sum, s) => sum + s.count, 0);
  let offset = 0;
  return (
    <View testID={testID} style={{ gap: 16 }}>
      <View style={{ alignSelf: "center", width: size, height: size }}>
        <Svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={colors.surfaceMuted}
            strokeWidth={20}
          />
          {segments.map((segment) => {
            const length = total ? (circumference * segment.count) / total : 0,
              start = offset;
            offset += length;
            return length > 0 ? (
              <Circle
                key={segment.key}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={segment.color}
                strokeWidth={selected === segment.key ? 24 : 20}
                opacity={selected && selected !== segment.key ? 0.35 : 1}
                strokeDasharray={[length, circumference - length]}
                strokeDashoffset={-start}
                rotation={-90}
                origin={`${size / 2},${size / 2}`}
              />
            ) : null;
          })}
        </Svg>
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            inset: 0,
            alignItems: "center",
            justifyContent: "center",
            padding: 35,
          }}
        >
          <AppText
            variant="title"
            testID={testID + "-value"}
            style={{ textAlign: "center" }}
          >
            {center}
          </AppText>
          <AppText muted variant="caption" style={{ textAlign: "center" }}>
            {caption}
          </AppText>
        </View>
      </View>
      {segments.map((segment) => (
        <Pressable
          key={segment.key}
          accessibilityRole="button"
          accessibilityLabel={segment.label + ": " + segment.count}
          accessibilityState={{ selected: selected === segment.key }}
          onPress={() =>
            setSelected(selected === segment.key ? null : segment.key)
          }
          style={{
            minHeight: 44,
            padding: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: selected === segment.key ? segment.color : colors.line,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <View
            style={{
              width: 12,
              height: 12,
              borderRadius: 4,
              backgroundColor: segment.color,
            }}
          />
          <AppText variant="caption" style={{ flex: 1 }}>
            {segment.label}
          </AppText>
          <AppText>{segment.count}</AppText>
        </Pressable>
      ))}
      {total === 0 ? (
        <AppText muted variant="caption">
          {t("no_data_for_this_ring_yet_bd2725")}
        </AppText>
      ) : null}
    </View>
  );
}
