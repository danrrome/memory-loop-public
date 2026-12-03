import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { BrowserController, type BrowserState } from "./browser-controller";
import type { BrowserFilter } from "./types";
const empty: BrowserState = {
  page: null,
  busy: true,
  error: null,
  loadingMore: false,
};
export function useBrowser(filter: BrowserFilter) {
  const { api, profile, refreshEpoch } = useAuthSession(),
    owner = profile?.id;
  const controller = useMemo(
    () => (api && owner ? new BrowserController(api, owner) : null),
    [api, owner],
  );
  const [observed, setObserved] = useState<{
    controller: BrowserController | null;
    state: BrowserState;
  }>({ controller: null, state: empty });
  const refresh = useCallback(
    () => controller?.search(filter),
    [
      controller,
      filter.q,
      filter.deck_id,
      filter.include_children,
      refreshEpoch,
    ],
  );
  useFocusEffect(
    useCallback(() => {
      if (!controller) return;
      const off = controller.subscribe((state) =>
        setObserved({ controller, state }),
      );
      void refresh();
      return () => {
        off();
        controller.stop();
      };
    }, [controller, refresh]),
  );
  return {
    ...(observed.controller === controller ? observed.state : empty),
    refresh,
    more: () => controller?.more(),
  };
}
