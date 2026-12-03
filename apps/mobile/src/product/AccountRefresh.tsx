import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useAuthSession } from "../auth/AuthSessionProvider";
export function AccountRefresh() {
  const auth = useAuthSession(),
    latest = useRef(auth);
  latest.current = auth;
  useEffect(() => {
    let running = false;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active" || running || !latest.current.profile) return;
      running = true;
      void latest.current.retry().finally(() => {
        running = false;
      });
    });
    return () => subscription.remove();
  }, []);
  return null;
}
