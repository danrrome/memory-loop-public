import { Redirect, Stack } from "expo-router";
import { useAuthSession } from "./AuthSessionProvider";
import { AuthLoadingView, AuthUnavailableView } from "./AuthStatusView";
export function PersonalStack() {
  const { status, profile, retry } = useAuthSession();
  if (status === "loading") return <AuthLoadingView />;
  if (status === "unavailable") return <AuthUnavailableView retry={retry} />;
  if (status !== "signed-in" && status !== "offline")
    return <Redirect href="/auth/sign-in" />;
  if (!profile?.onboarding_completed) return <Redirect href="/onboarding" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
