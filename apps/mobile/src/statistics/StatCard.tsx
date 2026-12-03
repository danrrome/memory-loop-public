import type { PropsWithChildren } from "react";
import { View } from "react-native";
import { Panel } from "../ui/Panel";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
export function StatCard({
  title,
  description,
  testID,
  children,
}: PropsWithChildren<{
  title: string;
  description?: string;
  testID?: string;
}>) {
  return (
    <Panel testID={testID}>
      <AppText variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {description ? (
        <AppText muted variant="caption">
          {description}
        </AppText>
      ) : null}
      {children}
    </Panel>
  );
}
export function Metrics({
  items,
}: {
  items: Array<{ label: string; value: number | string; testID?: string }>;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      {items.map((item) => (
        <View
          key={item.label}
          style={{
            flexGrow: 1,
            flexBasis: "44%",
            minWidth: 90,
            padding: 12,
            borderRadius: 14,
            backgroundColor: colors.surfaceMuted,
            gap: 6,
          }}
        >
          <AppText
            testID={item.testID}
            variant="title"
            style={{ color: colors.accent }}
          >
            {item.value}
          </AppText>
          <AppText muted variant="caption">
            {item.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}
