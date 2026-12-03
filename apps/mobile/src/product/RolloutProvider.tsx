import { AppState } from "react-native";
import { isPersonal } from "../personal/edition";
import { createContext, useCallback, useContext, useEffect, useState, type PropsWithChildren } from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { getAuthRuntimeConfig } from "../auth/client-instance";
import { checkReadiness, collectionAccessible, type RolloutPhase } from "../api/readiness";

const Context = createContext({ phase: "idle" as RolloutPhase, collectionReady: false, needsPreparation: false, retry: () => {} });
export function RolloutProvider({ children }: PropsWithChildren) {
  const auth = useAuthSession();
  const authenticated = auth.status === "signed-in" || auth.status === "offline";
  const owner = authenticated ? auth.profile?.id || null : null;
  const [result, setResult] = useState<{ owner: string | null; phase: RolloutPhase }>({ owner: null, phase: "idle" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => { if (state === "active") retry(); });
    return () => subscription.remove();
  }, [retry]);
  useEffect(() => {
    if (!owner) {
      if (auth.status === "signed-out" || auth.status === "unconfigured") setResult({ owner: null, phase: "idle" });
      return;
    }
    if (auth.status === "offline") return;
    if (isPersonal) { setResult({ owner, phase: "normal" }); return; }
    const config = getAuthRuntimeConfig();
    if (!config?.apiBaseUrl) { setResult({ owner, phase: "failed" }); return; }
    const abort = new AbortController();
    let active = true;
    setResult(previous => previous.owner === owner && ["normal","owner"].includes(previous.phase) ? previous : { owner, phase: "checking" });
    void checkReadiness(config, abort.signal).then(async phase => {
      if (active && ['normal','owner'].includes(phase) && !auth.profile?.onboarding_completed) await auth.refreshProfile();
      if (active) setResult({ owner, phase });
    }).catch(() => {
      if (active) setResult(previous => previous.owner === owner && ["normal","owner"].includes(previous.phase) ? previous : { owner, phase: "failed" });
    });
    return () => { active = false; abort.abort(); };
  }, [owner, auth.status, attempt]);
  const phase = result.owner === owner ? result.phase : "checking";
  const collectionReady = !auth.passwordRecovery && collectionAccessible(auth.status, phase, Boolean(auth.profile?.onboarding_completed));
  const needsPreparation = authenticated && !auth.passwordRecovery && !collectionReady;
  return <Context.Provider value={{ phase, collectionReady, needsPreparation, retry }}>{children}</Context.Provider>;
}
export const useRollout = () => useContext(Context);
