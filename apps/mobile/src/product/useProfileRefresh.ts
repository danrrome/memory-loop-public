import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { isProfile } from "../auth/session-api";
import { ProductApiFailure } from "../api/authenticated-client";
export function useProfileRefresh() {
  const { api, profile, acceptProfile } = useAuthSession();
  const owner = profile?.id;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!api || !owner) return;
    setBusy(true);
    setError(null);
    try {
      acceptProfile(await api.request(owner, "/me", isProfile));
    } catch (e) {
      setError(e instanceof ProductApiFailure ? e.code : "SERVER");
    } finally {
      setBusy(false);
    }
  }, [api, owner, acceptProfile]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  return { refresh, busy, error };
}
