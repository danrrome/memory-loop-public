import { createContext, useCallback, useContext, useEffect, useState, type PropsWithChildren } from "react";
import { personalClient } from "../personal/runtime";
import { PersonalLibraryGate } from "../personal/PersonalLibraryGate";
import { localOwner } from "../personal/collection";
import type { AuthenticatedClient } from "../api/authenticated-client";
import { isProfile, type ProductProfile } from "./session-api";
import type { DeviceSignOutResult } from "./logout";
import type { AuthSessionState } from "./session-controller";
type ContextValue = AuthSessionState & {
  api: AuthenticatedClient | null;
  acceptProfile: (profile: ProductProfile) => void;
  refreshProfile: () => Promise<void>;
  retry: () => Promise<void>;
  refreshEpoch: number;
  signOut: () => Promise<DeviceSignOutResult>;
};
const initial: ContextValue = {
  status: "unconfigured",
  profile: null,
  message: null,
  passwordRecovery: false,
  api: null,
  acceptProfile: () => {},
  refreshProfile: async () => {},
  retry: async () => {},
  refreshEpoch: 0,
  signOut: async () => ({ serverRevoked: false, localSignedOut: false }),
};
const Context = createContext<ContextValue>(initial);

export function AuthSessionProvider({ children }: PropsWithChildren) {
  return <PersonalLibraryGate><PersonalSessionProvider>{children}</PersonalSessionProvider></PersonalLibraryGate>;
}

// The existing screens receive a local session. No Service token or network
// bootstrap is created for the independent collection on this installation.
function PersonalSessionProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<AuthSessionState>({ status: "loading", profile: null, message: null, passwordRecovery: false });
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const [api] = useState(() => personalClient());
  const acceptProfile = useCallback((profile: ProductProfile) => setState({ status: "signed-in", profile, message: null, passwordRecovery: false }), []);
  const refresh = useCallback(async () => {
    try { acceptProfile(await api.request(localOwner, "/me", isProfile)); }
    catch { setState(s => ({ ...s, status: "unavailable" })); }
  }, [api, acceptProfile]);
  useEffect(() => { void refresh(); }, [refresh]);
  const value: ContextValue = { ...state, api, acceptProfile, refreshEpoch,
    refreshProfile: refresh,
    retry: async () => { await refresh(); setRefreshEpoch(v => v + 1); },
    signOut: async () => ({ serverRevoked: false, localSignedOut: false }),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}


export function useAuthSession() { return useContext(Context); }
