import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { StudyController, type StudyState } from "./controller";
import { getPendingReviewStore } from "./pending-instance";
export function useStudy(deckId: string, children: boolean) {
  const { api, profile, refreshEpoch } = useAuthSession(),
    owner = profile?.id;
  const controller = useMemo(
    () =>
      api && owner
        ? new StudyController(
            owner,
            { deck_id: deckId, include_children: children },
            api,
            getPendingReviewStore(),
            randomUUID,
          )
        : null,
    [api, owner, deckId, children],
  );
  const [state, setState] = useState<StudyState>({
    status: "loading",
    queue: null,
    pending: null,
    error: null,
    answered: 0,
    revealedAnswer: null,
  });
  useFocusEffect(
    useCallback(() => {
      if (!controller) return;
      const off = controller.subscribe(setState);
      void controller.start();
      return () => {
        off();
        controller.stop();
      };
    }, [controller, refreshEpoch]),
  );
  return { state, controller, owner };
}
