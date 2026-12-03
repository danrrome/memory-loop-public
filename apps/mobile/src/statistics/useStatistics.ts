import { useCallback, useMemo, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { StatisticsController, type StatisticsState } from "./controller";
import type { StatisticsFilter } from "./types";
const empty: StatisticsState = { data: null, busy: true, error: null };
export function useStatistics(filter: StatisticsFilter) {
  const { api, profile } = useAuthSession(),
    owner = profile?.id,
    controller = useMemo(
      () => (api && owner ? new StatisticsController(api, owner) : null),
      [api, owner],
    ),
    [observed, setObserved] = useState<{
      controller: StatisticsController | null;
      state: StatisticsState;
    }>({ controller: null, state: empty });
  const refresh = useCallback(
    () => controller?.refresh(filter),
    [
      controller,
      filter.period,
      filter.deck_id,
      filter.include_children,
      profile?.study_time_zone,
    ],
  );
  useFocusEffect(
    useCallback(() => {
      if (!controller) return;
      const off = controller.subscribe((state) =>
        setObserved({ controller, state }),
      );
      void refresh();
      const activity = AppState.addEventListener("change", (s) => {
        if (s === "active") void refresh();
        else controller.stop();
      });
      return () => {
        activity.remove();
        off();
        controller.stop();
      };
    }, [controller, refresh]),
  );
  return {
    ...(observed.controller === controller ? observed.state : empty),
    refresh,
  };
}
