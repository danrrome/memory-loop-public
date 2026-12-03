import {clearUpload} from "../notes/batch-storage";
import { isPersonal } from "../personal/edition";
import { personalClient } from "../personal/runtime";
import { PersonalLibraryGate } from "../personal/PersonalLibraryGate";
import { localOwner } from "../personal/collection";
import { createDisplayCache } from "../cache/instance";
import { AppState, Platform } from "react-native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import { getAuthRuntimeConfig, getSupabaseAuthClient } from "./client-instance";
import { AuthenticatedClient } from "../api/authenticated-client";
import { isProfile, type ProductProfile } from "./session-api";
import { establishProductSession } from "./session-api";
import { revokeProductSession } from "./session-api";
import { signOutCurrentDevice, type DeviceSignOutResult } from "./logout";
import { getPendingReviewStore } from "../study/pending-instance";
import {
  AuthSessionController,
  type AuthSessionState,
} from "./session-controller";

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
  return isPersonal ? <PersonalLibraryGate><PersonalSessionProvider>{children}</PersonalSessionProvider></PersonalLibraryGate> : <ServiceSessionProvider>{children}</ServiceSessionProvider>;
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

function ServiceSessionProvider({ children }: PropsWithChildren) {
  const config = useMemo(() => getAuthRuntimeConfig(), []);
  const client = useMemo(() => getSupabaseAuthClient(), []);
  const display = useMemo(() => createDisplayCache(config), [config]);
  const controller = useMemo(
    () =>
      new AuthSessionController(
        client?.auth || null,
        Boolean(
          config?.apiBaseUrl &&
          config.supabaseUrl &&
          config.supabasePublishableKey,
        ),
        (accessToken) => establishProductSession(config!, accessToken),
        display.session,
      ),
    [client, config, display],
  );
  const api = useMemo(
    () =>
      config?.apiBaseUrl
        ? new AuthenticatedClient(
            config.apiBaseUrl,
            controller,
            fetch,
            display.cache,
          )
        : null,
    [config, controller, display],
  );
  const [state, setState] = useState<AuthSessionState>(controller.snapshot());

  const [refreshEpoch, setRefreshEpoch] = useState(0);
  useEffect(() => {
    let previousStatus = controller.snapshot().status;
    let previousOwner: string | undefined;
    const unsubscribe = controller.subscribe((next) => {
      if (next.profile) {
        if (previousOwner && previousOwner !== next.profile.id)
          void getPendingReviewStore()
            .clear(previousOwner)
            .catch(() => {});
        previousOwner = next.profile.id;
      } else if (next.status === "signed-out" && previousOwner) {
        void getPendingReviewStore()
          .clear(previousOwner)
          .catch(() => {});
        previousOwner = undefined;
      }
      if (previousStatus === "offline" && next.status === "signed-in")
        setRefreshEpoch((v) => v + 1);
      previousStatus = next.status;
      setState(next);
    });
    controller.start();
    controller.setAppActive(
      Platform.OS === "web" || AppState.currentState === "active",
    );
    const appState = AppState.addEventListener("change", (value) =>
      controller.setAppActive(value === "active"),
    );
    return () => {
      appState.remove();
      unsubscribe();
      controller.stop();
    };
  }, [controller]);

  const acceptProfile = useCallback(
    (profile: ProductProfile) => controller.acceptProfile(profile),
    [controller],
  );
  const value: ContextValue = {
    refreshEpoch,
    ...state,
    api,
    acceptProfile,
    refreshProfile: async () => {
      const owner = controller.snapshot().profile?.id;
      if (api && owner)
        controller.acceptProfile(await api.request(owner, "/me", isProfile));
    },
    retry: async () => {
      await controller.retry();
    },
    signOut: async () => {
      const owner = controller.snapshot().profile?.id;
      const result: DeviceSignOutResult = client
        ? await signOutCurrentDevice(client.auth, (accessToken) => {
            if (!config) throw Error("Auth configuration unavailable");
            return revokeProductSession(config, accessToken);
          })
        : { serverRevoked: false, localSignedOut: false };
      const cacheCleared = controller.forgetLocalSession();
      let pendingCleared = true;
      if (owner)
        try {
          await getPendingReviewStore().clear(owner);
          await clearUpload(owner);
        } catch {
          pendingCleared = false;
        }
      return {
        ...result,
        cacheCleared: (await cacheCleared) && pendingCleared,
      };
    },
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAuthSession() {
  return useContext(Context);
}
