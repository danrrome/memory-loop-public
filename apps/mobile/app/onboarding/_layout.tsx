import { Redirect, Stack } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import {
  AuthLoadingView,
  AuthUnavailableView,
} from "../../src/auth/AuthStatusView";
export default function Layout() {
  const { status, profile, retry } = useAuthSession();
  if (status === "loading") return <AuthLoadingView />;
  if (status === "unavailable") return <AuthUnavailableView retry={retry} />;
  if (status !== "signed-in" && status !== "offline")
    return <Redirect href="/auth/sign-in" />;
  if (profile?.onboarding_completed) return <Redirect href="/(tabs)/decks" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
