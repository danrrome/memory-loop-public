import { Redirect } from "expo-router";
import { useAuthSession } from "../src/auth/AuthSessionProvider";
import { useRollout } from "../src/product/RolloutProvider";
import {
  AuthLoadingView,
  AuthUnavailableView,
} from "../src/auth/AuthStatusView";
export default function Index() {
  const { status, retry, profile, passwordRecovery } = useAuthSession();
  const { needsPreparation } = useRollout();
  if (status === "loading") return <AuthLoadingView />;
  if (status === "unavailable") return <AuthUnavailableView retry={retry} />;
  if (passwordRecovery) return <Redirect href="/auth/new-password" />;
  if (needsPreparation) return <Redirect href="/preparing" />;
  if (status === "signed-in" || status === "offline")
    return (
      <Redirect
        href={profile?.onboarding_completed ? "/(tabs)/decks" : "/onboarding"}
      />
    );
  if (status === "unconfigured") return <Redirect href="/auth/sign-up" />;
  return <Redirect href="/auth/sign-in" />;
}
