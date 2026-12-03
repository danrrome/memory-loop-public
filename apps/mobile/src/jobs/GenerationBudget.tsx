import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
type Budget = {
  used: number;
  limit: number;
  remaining: number;
  window_hours: number;
};
export function GenerationBudget() {
  const { api, profile } = useAuthSession(),
    owner = profile?.id,
    t = useMessages(),
    [value, set] = useState<{ owner?: string; budget: Budget } | null>(null);
  useFocusEffect(
    useCallback(() => {
      const abort = new AbortController();
      if (api && owner)
        void api
          .request(
            owner,
            "/generation-usage",
            (v): v is Budget =>
              !!v &&
              ["used", "limit", "remaining", "window_hours"].every((k) =>
                Number.isSafeInteger((v as Record<string, unknown>)[k]),
              ),
            undefined,
            { signal: abort.signal },
          )
          .then((budget) => {
            if (!abort.signal.aborted) set({ owner, budget });
          })
          .catch(() => {});
      return () => abort.abort();
    }, [api, owner]),
  );
  if (!value || value.owner !== owner) return null;
  return (
    <AppText muted>
      {t("budget_over_the_last_24_hours_a92a9c") +
        value.budget.used +
        " / " +
        value.budget.limit +
        t("units_dictionary_and_speech_cost_1_unit_illustrati_1d6fa9")}
    </AppText>
  );
}
