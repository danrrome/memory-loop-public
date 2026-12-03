import { LocaleSync } from "../src/locales/LocaleSync";
import { useMessages } from "../src/product/i18n";
import { AccountRefresh } from "../src/product/AccountRefresh";
import { DecksProvider } from "../src/product/DecksProvider";
import "react-native-url-polyfill/auto";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppFonts } from "../src/ui/AppFonts";
import { colors } from "../src/ui/theme";
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import { Screen } from "../src/ui/Screen";
import { ErrorState } from "../src/ui/ErrorState";
import { ServerConnection } from "../src/api/ServerConnection";
import { AuthSessionProvider } from "../src/auth/AuthSessionProvider";
import { useAuthSession } from "../src/auth/AuthSessionProvider";
import { RolloutProvider, useRollout } from "../src/product/RolloutProvider";

function AppNavigation() {
  const auth = useAuthSession();
  const rollout = useRollout();
  const signedIn = auth.status === "signed-in" || auth.status === "offline";
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.page } }}>
    <Stack.Screen name="index" />
    <Stack.Protected guard={rollout.needsPreparation}><Stack.Screen name="preparing" /></Stack.Protected>
    <Stack.Protected guard={!signedIn || rollout.collectionReady}>
      <Stack.Screen name="(tabs)" /><Stack.Screen name="onboarding" />
      <Stack.Screen name="cards" /><Stack.Screen name="decks" /><Stack.Screen name="jobs" />
      <Stack.Screen name="notes" /><Stack.Screen name="settings" /><Stack.Screen name="starter" />
      <Stack.Screen name="study" /><Stack.Screen name="component-preview" />
    </Stack.Protected>
  </Stack>;
}

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  const t = useMessages();
  // Техническое исключение не показывается пользователю: оно может содержать данные запроса.
  return (
    <SafeAreaProvider>
      <AppFonts>
        <Screen title="Memory Loop" bottomInset>
          <ErrorState
            onRetry={() => void retry()}
            message={t("could_not_open_this_screen_try_again_ad258b")}
          />
        </Screen>
      </AppFonts>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  const t = useMessages();
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <AppFonts>
        <AuthSessionProvider>
          <LocaleSync />
          <RolloutProvider>
          <DecksProvider>
            <AccountRefresh />
            <ServerConnection>
              <StatusBar style="light" />
              <AppNavigation />
            </ServerConnection>
          </DecksProvider>
          </RolloutProvider>
        </AuthSessionProvider>
      </AppFonts>
    </SafeAreaProvider>
  );
}
