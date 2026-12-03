import { withAuthDeadline } from "./deadline";
import { text } from "../locales/messages";
import type { SessionCache } from "../cache/session-cache";
import { SessionBootstrapError, type ProductProfile } from "./session-api";

export type AuthSessionStatus =
  | "loading"
  | "unconfigured"
  | "signed-out"
  | "signed-in"
  | "offline"
  | "unavailable";
export type ProviderSession = { access_token: string };
export type AuthSessionState = {
  status: AuthSessionStatus;
  profile: ProductProfile | null;
  message: string | null;
  passwordRecovery: boolean;
};

export type SupabaseAuthRuntime = {
  getSession(): Promise<{
    data: { session: ProviderSession | null };
    error?: unknown;
  }>;
  onAuthStateChange(
    callback: (event: string, session: ProviderSession | null) => void,
  ): {
    data: { subscription: { unsubscribe(): void } };
  };
  startAutoRefresh(): void;
  stopAutoRefresh(): void;
  signOut(options: { scope: "local" }): Promise<{ error?: unknown }>;
};

type Bootstrap = (accessToken: string) => Promise<ProductProfile>;
export type RequestScope = {
  ownerId: string;
  accessToken: string;
  revision: number;
};

type Listener = (state: AuthSessionState) => void;

const revokedCodes = new Set(["SESSION_REJECTED", "ACCOUNT_UNAVAILABLE"]);

function transientProviderError(error: unknown) {
  if (error instanceof TypeError) return true;
  const value = error as { name?: string; status?: number } | null;
  return (
    value?.name === "AuthRetryableFetchError" ||
    [0, 502, 503, 504].includes(value?.status as number)
  );
}
function refreshWasRevoked(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const value = error as { status?: number; code?: string; name?: string };
  return (
    value.status === 400 ||
    value.status === 401 ||
    value.name === "AuthSessionMissingError" ||
    /refresh.*(invalid|expired|revoked)|invalid.*refresh/i.test(
      String(value.code || ""),
    )
  );
}

export class AuthSessionController {
  #auth: SupabaseAuthRuntime | null;
  #bootstrap: Bootstrap;
  #state: AuthSessionState;
  #passwordRecovery = false;
  #listeners = new Set<Listener>();
  #subscription: { unsubscribe(): void } | null = null;
  #generation = 0;
  #signedInToken: string | null = null;
  #active = false;
  #stopped = false;
  #deadlines = new AbortController();
  #pending = new Map<string, { generation: number; promise: Promise<void> }>();

  constructor(
    auth: SupabaseAuthRuntime | null,
    apiConfigured: boolean,
    bootstrap: Bootstrap,
    private cache?: SessionCache,
    private timing: { timeoutMs?: number } = {},
  ) {
    this.#auth = auth;
    this.#bootstrap = bootstrap;
    this.#state = {
      status: auth && apiConfigured ? "loading" : "unconfigured",
      profile: null,
      message: null,
      passwordRecovery: false,
    };
  }

  #wait<T>(operation: PromiseLike<T>) {
    return withAuthDeadline(operation, {
      timeoutMs: this.timing.timeoutMs ?? 12_000,
      signal: this.#deadlines.signal,
    });
  }
  async #cached(token: string | null) {
    try {
      return this.cache ? await this.#wait(this.cache.restore(token)) : null;
    } catch {
      return null;
    }
  }

  snapshot() {
    return this.#state;
  }

  subscribe(listener: Listener) {
    this.#listeners.add(listener);
    listener(this.#state);
    return () => this.#listeners.delete(listener);
  }

  #publish(
    state: Omit<AuthSessionState, "passwordRecovery"> & {
      passwordRecovery?: boolean;
    },
  ) {
    this.#state = {
      ...state,
      passwordRecovery: state.passwordRecovery ?? this.#passwordRecovery,
    };
    for (const listener of this.#listeners) listener(this.#state);
  }

  start(): Promise<void> {
    if (
      !this.#auth ||
      this.#state.status === "unconfigured" ||
      this.#subscription
    )
      return Promise.resolve();
    this.#stopped = false;
    if (this.#deadlines.signal.aborted) this.#deadlines = new AbortController();
    const registration = this.#auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        void this.cache?.clear();
        this.#passwordRecovery = false;
        this.#generation += 1;
        this.#signedInToken = null;
        this.#publish({ status: "signed-out", profile: null, message: null });
      } else if (event === "PASSWORD_RECOVERY") {
        this.#passwordRecovery = true;
        this.#publish({
          status: "loading",
          profile: null,
          message: null,
          passwordRecovery: true,
        });
        if (session?.access_token) void this.#sync(session.access_token);
      } else if (event === "USER_UPDATED") {
        this.#passwordRecovery = false;
        this.#publish({ ...this.#state, passwordRecovery: false });
        if (session?.access_token) void this.#sync(session.access_token);
      } else if (session?.access_token) {
        if (event === "SIGNED_IN" && this.#passwordRecovery) {
          this.#passwordRecovery = false;
          this.#publish({ ...this.#state, passwordRecovery: false });
        }
        void this.#sync(session.access_token);
      } else if (event === "INITIAL_SESSION") {
        // An expired refresh can emit a null initial event during a network outage.
        // getSession distinguishes that from a definitive missing session.
        void this.restore();
      }
    });
    this.#subscription = registration.data.subscription;
    return this.restore();
  }

  setAppActive(active: boolean) {
    if (
      !this.#auth ||
      this.#state.status === "unconfigured" ||
      this.#active === active
    )
      return;
    this.#active = active;
    if (active) this.#auth.startAutoRefresh();
    else this.#auth.stopAutoRefresh();
  }

  async restore() {
    if (!this.#auth || this.#state.status === "unconfigured") return;
    const generation = this.#generation;
    if (this.#state.status !== "signed-in" && this.#state.status !== "offline")
      this.#publish({ status: "loading", profile: null, message: null });
    let result: { data: { session: ProviderSession | null }; error?: unknown };
    try {
      result = await this.#wait(this.#auth.getSession());
    } catch (error) {
      if (
        transientProviderError(error) &&
        (await this.#restoreCache(null, generation))
      )
        return;
      if (!this.#stopped && generation === this.#generation) {
        this.#publish({
          status: "unavailable",
          profile: null,
          message: text("could_not_verify_the_saved_session_e92243"),
        });
      }
      return;
    }
    if (this.#stopped || generation !== this.#generation) return;
    if (result.error) {
      if (refreshWasRevoked(result.error)) {
        void this.cache?.clear();
        this.#signedInToken = null;
        this.#publish({ status: "signed-out", profile: null, message: null });
        try {
          await this.#auth.signOut({ scope: "local" });
        } catch {}
      } else {
        if (
          transientProviderError(result.error) &&
          (await this.#restoreCache(
            result.data.session?.access_token || null,
            generation,
          ))
        )
          return;
        this.#publish({
          status: "unavailable",
          profile: null,
          message: text("could_not_verify_the_saved_session_e92243"),
        });
      }
      return;
    }
    if (!result.data.session?.access_token) {
      void this.cache?.clear();
      this.#generation += 1;
      this.#signedInToken = null;
      this.#publish({ status: "signed-out", profile: null, message: null });
      return;
    }
    await this.#sync(result.data.session.access_token);
  }

  retry() {
    if (this.#state.profile) this.markOffline();
    this.#signedInToken = null;
    return this.restore();
  }

  async requestScope(ownerId: string): Promise<RequestScope | null> {
    if (this.#state.status === "offline") return null;
    await this.restore();
    if (
      this.#state.status !== "signed-in" ||
      this.#state.profile?.id !== ownerId ||
      !this.#signedInToken
    )
      return null;
    return {
      ownerId,
      accessToken: this.#signedInToken,
      revision: this.#generation,
    };
  }
  scopeIsCurrent(scope: RequestScope) {
    return (
      !this.#stopped &&
      (this.#state.status === "signed-in" ||
        this.#state.status === "offline") &&
      this.#state.profile?.id === scope.ownerId &&
      this.#signedInToken === scope.accessToken &&
      this.#generation === scope.revision
    );
  }
  acceptProfile(profile: ProductProfile) {
    if (
      this.#state.status === "signed-in" &&
      this.#state.profile?.id === profile.id &&
      profile.version >= this.#state.profile.version
    ) {
      this.#publish({ ...this.#state, profile });
      if (this.#signedInToken)
        void this.cache?.remember(this.#signedInToken, profile);
    }
  }

  forgetLocalSession() {
    this.#deadlines.abort();
    this.#deadlines = new AbortController();
    const cleared = this.cache?.clear() || Promise.resolve(true);
    this.#generation += 1;
    this.#signedInToken = null;
    this.#passwordRecovery = false;
    this.#publish({
      status: "signed-out",
      profile: null,
      message: null,
      passwordRecovery: false,
    });
    return cleared;
  }

  async rejectServerSession() {
    const cleared = this.forgetLocalSession(),
      generation = this.#generation;
    this.#publish({
      status: "loading",
      profile: null,
      message: text("session_closed_clearing_sign_in_on_this_device_969ba2"),
    });
    try {
      await this.#auth?.signOut({ scope: "local" });
    } catch {}
    await cleared;
    if (!this.#stopped && generation === this.#generation)
      this.#publish({ status: "signed-out", profile: null, message: null });
  }

  markOffline(owner?: string) {
    if (
      this.#state.status === "signed-in" &&
      this.#state.profile &&
      (!owner || this.#state.profile.id === owner)
    )
      this.#publish({
        ...this.#state,
        status: "offline",
        message: text(
          "no_server_connection_saved_data_is_available_to_vi_175a85",
        ),
      });
  }
  async #restoreCache(token: string | null, generation: number) {
    const profile = await this.#cached(token);
    if (!profile || this.#stopped || generation !== this.#generation)
      return false;
    this.#signedInToken = null;
    this.#publish({
      status: "offline",
      profile,
      message: text("saved_copy_changes_need_a_server_connection_f83fb5"),
    });
    return true;
  }
  stop() {
    this.#stopped = true;
    this.#deadlines.abort();
    this.#generation += 1;
    this.#subscription?.unsubscribe();
    this.#subscription = null;
    if (this.#active) this.setAppActive(false);
  }

  async #sync(accessToken: string) {
    if (this.#stopped) return;
    if (
      this.#state.status === "signed-in" &&
      this.#signedInToken === accessToken &&
      this.#state.profile
    ) {
      this.#publish({ ...this.#state, status: "signed-in", message: null });
      return;
    }
    const pending = this.#pending.get(accessToken);
    if (pending && pending.generation === this.#generation)
      return pending.promise;
    const generation = ++this.#generation;
    this.#signedInToken = null;
    if (this.#state.status !== "offline")
      this.#publish({ status: "loading", profile: null, message: null });
    const operation = (async () => {
      const cached = this.cache ? await this.#cached(accessToken) : null;
      if (this.#stopped || generation !== this.#generation)
        return Promise.reject(new Error("SESSION_CHANGED"));
      if (cached)
        this.#publish({
          status: "offline",
          profile: cached,
          message: text(
            "checking_the_connection_a_saved_copy_is_available__b6f8aa",
          ),
        });
      else if (this.cache)
        this.#publish({ status: "loading", profile: null, message: null });
      return this.#wait(this.#bootstrap(accessToken));
    })()
      .then(async (profile) => {
        if (!this.#stopped && generation === this.#generation) {
          try {
            if (this.cache)
              await this.#wait(this.cache.remember(accessToken, profile));
          } catch {
            // Cache persistence is optional after a verified server response.
          }
          if (this.#stopped || generation !== this.#generation) return;
          this.#signedInToken = accessToken;
          this.#publish({ status: "signed-in", profile, message: null });
        }
      })
      .catch(async (error) => {
        if (this.#stopped || generation !== this.#generation) return;
        if (revokedCodes.has(String(error?.code))) {
          void this.cache?.clear();
          this.#signedInToken = null;
          this.#publish({ status: "signed-out", profile: null, message: null });
          try {
            await this.#auth?.signOut({ scope: "local" });
          } catch {}
        } else {
          if (
            ((error instanceof SessionBootstrapError && error.code === "SERVER_UNAVAILABLE") || transientProviderError(error)) &&
            (await this.#restoreCache(accessToken, generation))
          )
            return;
          this.#signedInToken = null;
          this.#publish({
            status: "unavailable",
            profile: null,
            message:
              error instanceof SessionBootstrapError
                ? error.message
                : text("could_not_verify_the_session_try_again_later_8c61d0"),
          });
        }
      })
      .finally(() => {
        if (this.#pending.get(accessToken)?.generation === generation)
          this.#pending.delete(accessToken);
      });
    this.#pending.set(accessToken, { generation, promise: operation });
    return operation;
  }
}
