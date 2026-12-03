import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { AppState } from "react-native";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { isJob, isJobPage, terminal, type Job } from "./types";
// Poll only the visible account's screen. The server keeps working after navigation.
export function useJobs(id?: string, cursor = "", enabled = true) {
  const { api, profile } = useAuthSession(),
    owner = profile?.id;
  const [revision, revise] = useState(0);
  const [state, set] = useState<{
    owner?: string;
    key: string;
    items: Job[];
    next: string | null;
    error: boolean;
    busy: boolean;
  }>({ key: "", items: [], next: null, error: false, busy: true });
  const key = id || cursor;
  useFocusEffect(
    useCallback(() => {
      let active = true,
        attempt = 0,
        timer: ReturnType<typeof setTimeout> | undefined,
        request: AbortController | undefined;
      async function poll() {
        if (
          !enabled ||
          !active ||
          !api ||
          !owner ||
          (AppState.currentState && AppState.currentState !== "active")
        )
          return;
        request?.abort();
        request = new AbortController();
        const currentAttempt = ++attempt;
        try {
          const page = id
            ? {
                items: [
                  await api.request(owner, "/jobs/" + id, isJob, undefined, {
                    signal: request.signal,
                  }),
                ],
                next_cursor: null,
              }
            : await api.request(
                owner,
                "/jobs" +
                  (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
                isJobPage,
                undefined,
                { signal: request.signal },
              );
          if (!active || currentAttempt !== attempt) return;
          set({
            owner,
            key,
            items: page.items,
            next: page.next_cursor,
            error: false,
            busy: false,
          });
          if (!id || !terminal(page.items[0])) timer = setTimeout(poll, 3000);
        } catch {
          if (active && currentAttempt === attempt)
            set({
              owner,
              key,
              items: [],
              next: null,
              error: true,
              busy: false,
            });
        }
      }
      set({ owner, key, items: [], next: null, error: false, busy: true });
      void poll();
      const listener = AppState.addEventListener("change", (s) => {
        clearTimeout(timer);
        attempt++;
        request?.abort();
        if (s === "active") void poll();
      });
      return () => {
        active = false;
        clearTimeout(timer);
        attempt++;
        request?.abort();
        listener.remove();
      };
    }, [api, owner, id, cursor, key, revision, enabled]),
  );
  return {
    ...(state.owner === owner && state.key === key
      ? state
      : { items: [], next: null, error: false, busy: true }),
    refresh: () => revise((v) => v + 1),
  };
}
