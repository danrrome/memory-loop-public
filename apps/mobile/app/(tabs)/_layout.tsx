import { isPersonal } from "../../src/personal/edition";
import { useMessages } from "../../src/product/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import { colors } from "../../src/ui/theme";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Redirect } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import {
  AuthLoadingView,
  AuthUnavailableView,
} from "../../src/auth/AuthStatusView";

const icons = {
  decks: "layers-outline",
  library: "albums-outline",
  statistics: "stats-chart-outline",
  profile: "person-circle-outline",
} as const;
export default function TabLayout() {
  const t = useMessages();
  const insets = useSafeAreaInsets();
  const { status, retry, profile } = useAuthSession();
  if (status === "loading") return <AuthLoadingView />;
  if (status === "unavailable") return <AuthUnavailableView retry={retry} />;
  if (status === "unconfigured") return <Redirect href="/auth/sign-up" />;
  if (status !== "signed-in" && status !== "offline")
    return <Redirect href="/auth/sign-in" />;
  if (!profile?.onboarding_completed) return <Redirect href="/onboarding" />;
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.page,
          borderTopColor: colors.line,
          height: 74 + insets.bottom,
          paddingTop: 6,
          paddingBottom: Math.max(8, insets.bottom),
        },
        tabBarLabelStyle: { fontSize: 11, lineHeight: 16, marginBottom: 4 },
        tabBarIcon: ({ color, size }) => (
          <Ionicons
            name={icons[route.name as keyof typeof icons]}
            color={color}
            size={size}
          />
        ),
      })}
    >
      <Tabs.Screen name="decks" options={{ title: t("decks_a7f1e0") }} />
      <Tabs.Screen name="library" options={{ title: t("cards_30c92f") }} />
      <Tabs.Screen
        name="statistics"
        options={{ title: t("statistics_ab703a"), href: isPersonal ? null : undefined }}
      />
      <Tabs.Screen name="profile" options={{ title: t("profile_956a22") }} />
    </Tabs>
  );
}
