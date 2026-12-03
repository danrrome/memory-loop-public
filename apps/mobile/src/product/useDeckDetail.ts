import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { deckUrl, isDeck, type Deck } from "./decks";
import { ProductApiFailure } from "../api/authenticated-client";
export function useDeckDetail(id: string, children: boolean) {
  const { api, profile, refreshEpoch } = useAuthSession(),
    owner = profile?.id;
  const [deck, setDeck] = useState<Deck | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const revision = ++generation.current;
    if (!api || !owner) return null;
    setBusy(true);
    setDeck(null);
    setError(null);
    try {
      const d = await api.read(
        owner,
        deckUrl(id) + "?include_children=" + String(children),
        isDeck,
        {
          onCached: (entry) => {
            if (revision === generation.current) {
              setDeck(entry.value);
              setBusy(false);
            }
          },
        },
      );
      if (revision === generation.current) {
        setDeck(d);
        return d;
      }
    } catch (e) {
      if (revision === generation.current)
        setError(e instanceof ProductApiFailure ? e.code : "SERVER");
    } finally {
      if (revision === generation.current) setBusy(false);
    }
    return null;
  }, [api, owner, id, children, refreshEpoch]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        generation.current++;
      };
    }, [refresh]),
  );
  return { deck, busy, error, refresh };
}
