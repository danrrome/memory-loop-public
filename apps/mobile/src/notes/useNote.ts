import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { ProductApiFailure } from "../api/authenticated-client";
import {
  isNote,
  notePath,
  isCardPage,
  type Note,
  type CardSummary,
} from "./types";
export function useNote(id: string) {
  const { api, profile, refreshEpoch } = useAuthSession(),
    owner = profile?.id,
    revision = useRef(0),
    request = useRef<AbortController | null>(null);
  const [state, setState] = useState<{
    owner?: string;
    id: string;
    note: Note | null;
    cards: CardSummary[];
    busy: boolean;
    error: string | null;
  }>({ id, note: null, cards: [], busy: false, error: null });
  const refresh = useCallback(async () => {
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    const v = ++revision.current;
    setState((s) =>
      s.owner === owner && s.id === id
        ? { ...s, busy: true, error: null }
        : { owner, id, note: null, cards: [], busy: true, error: null },
    );
    if (!api || !owner) return;
    try {
      const [note, cards] = await Promise.all([
        api.read(owner, notePath(id), isNote, {
          signal: abort.signal,
          onCached: (entry) => {
            if (v === revision.current)
              setState((s) => ({ ...s, note: entry.value, busy: false }));
          },
        }),
        api.read(owner, notePath(id) + "/cards", isCardPage, {
          signal: abort.signal,
          onCached: (entry) => {
            if (v === revision.current)
              setState((s) => ({ ...s, cards: entry.value.items }));
          },
        }),
      ]);
      if (v === revision.current)
        setState({
          owner,
          id,
          note,
          cards: cards.items,
          busy: false,
          error: null,
        });
    } catch (e) {
      if (v === revision.current)
        setState({
          owner,
          id,
          note: null,
          cards: [],
          busy: false,
          error: e instanceof ProductApiFailure ? e.code : "INVALID_REQUEST",
        });
    }
  }, [api, owner, id, refreshEpoch]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        revision.current++;
        request.current?.abort();
      };
    }, [refresh]),
  );
  return {
    ...(state.owner === owner && state.id === id
      ? state
      : { note: null, cards: [], busy: true, error: null }),
    refresh,
  };
}
