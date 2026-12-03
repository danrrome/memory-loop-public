import { readRuntimeConfig } from "../config/instance";
import { isPersonal } from "../personal/edition";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";
import { checkHealth } from "./health";
type State = "unconfigured" | "loading" | "ready" | "failed";
const Connection = createContext<{ state: State; retry: () => void }>({
  state: "unconfigured",
  retry: () => {},
});

export function ServerConnection({ children }: PropsWithChildren) {
  const [state, setState] = useState<State>("unconfigured");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    if (isPersonal) { setState("ready"); return; }
    const controller = new AbortController();
    let active = true;
    try {
      const config = readRuntimeConfig();
      if (!config.apiBaseUrl) {
        setState("unconfigured");
        return;
      }
      setState("loading");
      checkHealth(config, controller.signal)
        .then(() => {
          if (active) setState("ready");
        })
        .catch(() => {
          if (active && !controller.signal.aborted) setState("failed");
        });
    } catch {
      setState("failed");
    }
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt]);
  return (
    <Connection.Provider value={{ state, retry }}>
      {children}
    </Connection.Provider>
  );
}
export const useServerConnection = () => useContext(Connection);
