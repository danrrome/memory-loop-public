import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { ProductApiFailure } from "../api/authenticated-client";
import { loadDecks, type Deck } from "./decks";
import { useRollout } from "./RolloutProvider";
type State = {
  owner: string | null;
  items: Deck[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
};
const empty: State = {
  owner: null,
  items: [],
  loading: false,
  loaded: false,
  error: null,
};
const Context = createContext<State & { refresh: () => Promise<void> }>({
  ...empty,
  refresh: async () => {},
});
export function DecksProvider({ children }: PropsWithChildren) {
  const { collectionReady } = useRollout();
  const auth = useAuthSession(),
    owner =
      collectionReady && (auth.status === "signed-in" || auth.status === "offline")
        ? auth.profile?.id || null
        : null;
  const [state, setState] = useState<State>(empty),
    generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    if (!auth.api || !owner) return;
    setState((s) => ({
      ...(s.owner === owner ? s : empty),
      owner,
      loading: true,
      error: null,
    }));
    try {
      const items = await loadDecks(auth.api, owner, (items) => {
        if (generation.current === version)
          setState({ owner, items, loading: false, loaded: true, error: null });
      });
      if (generation.current === version)
        setState({ owner, items, loading: false, loaded: true, error: null });
    } catch (e) {
      if (generation.current === version)
        setState((s) => ({
          ...s,
          loading: false,
          error: e instanceof ProductApiFailure ? e.code : "SERVER",
        }));
    }
  }, [auth.api, owner, auth.refreshEpoch]);
  useEffect(() => {
    setState(empty);
    void refresh();
    return () => {
      generation.current++;
    };
  }, [refresh]);
  return (
    <Context.Provider
      value={{ ...(state.owner === owner ? state : empty), refresh }}
    >
      {children}
    </Context.Provider>
  );
}
export function useDecks() {
  return useContext(Context);
}
