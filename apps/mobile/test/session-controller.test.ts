import test from "node:test";
import assert from "node:assert/strict";
import {
  AuthSessionController,
  type ProviderSession,
  type SupabaseAuthRuntime,
} from "../src/auth/session-controller";
import {
  SessionBootstrapError,
  type ProductProfile,
} from "../src/auth/session-api";

const profile: ProductProfile = {
  id: "4f392fc9-52dc-4a2a-9fb8-b5a0a7ac1234",
  version: 1,
  onboarding_completed: true,
  display_name: "Ученик",
  interface_language: "ru",
  translation_language: "ru",
  study_languages: ["en"],
  study_time_zone: "Europe/London",
};

function harness() {
  let callback:
    ((event: string, session: ProviderSession | null) => void) | null = null;
  let storedSession: ProviderSession | null = null;
  let readError: unknown;
  const counters = {
    refreshStarted: 0,
    refreshStopped: 0,
    signedOut: 0,
    unsubscribed: 0,
    bootstrapped: 0,
  };
  const auth: SupabaseAuthRuntime = {
    async getSession() {
      return { data: { session: storedSession }, error: readError };
    },
    onAuthStateChange(next) {
      callback = next;
      return {
        data: {
          subscription: {
            unsubscribe() {
              counters.unsubscribed += 1;
            },
          },
        },
      };
    },
    startAutoRefresh() {
      counters.refreshStarted += 1;
    },
    stopAutoRefresh() {
      counters.refreshStopped += 1;
    },
    async signOut(options) {
      assert.deepEqual(options, { scope: "local" });
      counters.signedOut += 1;
      storedSession = null;
      return {};
    },
  };
  const controller = new AuthSessionController(auth, true, async (token) => {
    counters.bootstrapped += 1;
    if (token === "rejected-token")
      throw Object.assign(new Error("rejected"), { code: "SESSION_REJECTED" });
    if (token === "server-down-token")
      throw new SessionBootstrapError("SERVER_UNAVAILABLE");
    return profile;
  });
  return {
    controller,
    counters,
    setStoredSession(session: ProviderSession | null) {
      storedSession = session;
    },
    setReadError(error: unknown) {
      readError = error;
    },
    emit(event: string, session: ProviderSession | null) {
      callback?.(event, session);
    },
  };
}

test("restores a stored session through the product API", async () => {
  const h = harness();
  h.setStoredSession({ access_token: "saved-token" });
  await h.controller.start();
  assert.equal(h.controller.snapshot().status, "signed-in");
  assert.equal(h.controller.snapshot().profile, profile);
  assert.equal(h.counters.bootstrapped, 1);
});

test("a refreshed provider token is checked with the product API", async () => {
  const h = harness();
  await h.controller.start();
  h.emit("TOKEN_REFRESHED", { access_token: "fresh-token" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.controller.snapshot().status, "signed-in");
  assert.equal(h.counters.bootstrapped, 1);
});

test("a product server rejection clears the local session", async () => {
  const h = harness();
  await h.controller.start();
  h.emit("SIGNED_IN", { access_token: "rejected-token" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.controller.snapshot().status, "signed-out");
  assert.equal(h.counters.signedOut, 1);
});

test("a temporary server error keeps the provider session for retry", async () => {
  const h = harness();
  await h.controller.start();
  h.emit("SIGNED_IN", { access_token: "server-down-token" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.controller.snapshot().status, "unavailable");
  assert.equal(h.counters.signedOut, 0);
  assert.equal(
    h.controller.snapshot().message,
    "Сервер временно недоступен. Попробуйте позже.",
  );
});

test("app activity starts and stops the provider auto-refresh timer", async () => {
  const h = harness();
  await h.controller.start();
  h.controller.setAppActive(true);
  h.controller.setAppActive(true);
  h.controller.setAppActive(false);
  assert.deepEqual(
    [h.counters.refreshStarted, h.counters.refreshStopped],
    [1, 1],
  );
  h.controller.stop();
  assert.equal(h.counters.unsubscribed, 1);
});

test("an auth sign-out event invalidates older session bootstrap work", async () => {
  let callback:
    ((event: string, session: ProviderSession | null) => void) | undefined;
  let release: ((value: ProductProfile) => void) | undefined;
  const controller = new AuthSessionController(
    {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange(next) {
        callback = next;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      startAutoRefresh() {},
      stopAutoRefresh() {},
      async signOut() {
        return {};
      },
    },
    true,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await controller.start();
  callback?.("SIGNED_IN", { access_token: "delayed-token" });
  callback?.("SIGNED_OUT", null);
  release?.(profile);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.snapshot().status, "signed-out");
});

test("a rejected refresh clears the stale session", async () => {
  const h = harness();
  h.setReadError(
    Object.assign(new Error("refresh token expired"), { status: 400 }),
  );
  await h.controller.start();
  assert.equal(h.controller.snapshot().status, "signed-out");
  assert.equal(h.counters.signedOut, 1);
});

test("password recovery is available only during the provider recovery event", async () => {
  const h = harness();
  await h.controller.start();
  h.emit("PASSWORD_RECOVERY", { access_token: "recovery-session-token" });
  assert.equal(h.controller.snapshot().passwordRecovery, true);
  h.emit("USER_UPDATED", { access_token: "recovery-session-token" });
  assert.equal(h.controller.snapshot().passwordRecovery, false);
  h.emit("PASSWORD_RECOVERY", { access_token: "recovery-session-token" });
  h.emit("SIGNED_OUT", null);
  assert.equal(h.controller.snapshot().passwordRecovery, false);
});

test("rechecking the same session stays ready and scopes expire on sign-out", async () => {
  const h = harness();
  h.setStoredSession({ access_token: "saved-token" });
  await h.controller.start();
  const scope = await h.controller.requestScope(profile.id);
  assert.ok(scope);
  assert.equal(h.controller.snapshot().status, "signed-in");
  assert.equal(h.counters.bootstrapped, 1);
  assert.equal(h.controller.scopeIsCurrent(scope), true);
  h.controller.forgetLocalSession();
  assert.equal(h.controller.scopeIsCurrent(scope), false);
});
test("missing provider session clears verification and profile versions never go backwards", async () => {
  const h = harness();
  h.setStoredSession({ access_token: "saved-token" });
  await h.controller.start();
  h.controller.acceptProfile({ ...profile, version: 3 });
  h.controller.acceptProfile({ ...profile, version: 2 });
  assert.equal(h.controller.snapshot().profile?.version, 3);
  h.setStoredSession(null);
  await h.controller.restore();
  assert.equal(h.controller.snapshot().profile, null);
  h.setStoredSession({ access_token: "saved-token" });
  await h.controller.restore();
  assert.equal(h.counters.bootstrapped, 2);
});

test("switching away and back while bootstrap is pending revalidates the last account", async () => {
  let callback:
    ((event: string, session: ProviderSession | null) => void) | undefined;
  const releases: Array<(p: ProductProfile) => void> = [];
  const controller = new AuthSessionController(
    {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: (next) => {
        callback = next;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      startAutoRefresh() {},
      stopAutoRefresh() {},
      signOut: async () => ({}),
    },
    true,
    () => new Promise((resolve) => releases.push(resolve)),
  );
  await controller.start();
  callback?.("SIGNED_IN", { access_token: "a" });
  callback?.("SIGNED_IN", { access_token: "b" });
  callback?.("SIGNED_IN", { access_token: "a" });
  assert.equal(releases.length, 3);
  releases[0](profile);
  releases[1]({ ...profile, id: "other" });
  releases[2](profile);
  await new Promise((r) => setImmediate(r));
  assert.equal(controller.snapshot().profile?.id, profile.id);
});
test("server revocation clears the provider session as well as the visible profile", async () => {
  const h = harness();
  h.setStoredSession({ access_token: "saved-token" });
  await h.controller.start();
  await h.controller.rejectServerSession();
  assert.equal(h.counters.signedOut, 1);
  assert.equal(h.controller.snapshot().status, "signed-out");
  assert.equal(h.controller.snapshot().profile, null);
  assert.equal(await h.controller.requestScope(profile.id), null);
});


test('a provider that never answers leaves loading and preserves its credentials',async()=>{
 let signedOut=0;
 const auth:SupabaseAuthRuntime={getSession:()=>new Promise(()=>{}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),startAutoRefresh(){},stopAutoRefresh(){},signOut:async()=>{signedOut++;return {};}};
 const controller=new AuthSessionController(auth,true,async()=>profile,undefined,{timeoutMs:10});
 await controller.start();assert.equal(controller.snapshot().status,'unavailable');assert.equal(signedOut,0);controller.stop();
});
test('a stalled product bootstrap does not keep the startup spinner forever',async()=>{
 const auth:SupabaseAuthRuntime={getSession:async()=>({data:{session:{access_token:'still-stored-token'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),startAutoRefresh(){},stopAutoRefresh(){},signOut:async()=>({})};
 const controller=new AuthSessionController(auth,true,()=>new Promise(()=>{}),undefined,{timeoutMs:10});
 await controller.start();assert.equal(controller.snapshot().status,'unavailable');controller.stop();
});
test('stopping while the provider is hung cancels its deadline without publishing a late state',async()=>{
 const auth:SupabaseAuthRuntime={getSession:()=>new Promise(()=>{}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),startAutoRefresh(){},stopAutoRefresh(){},signOut:async()=>({})};
 const controller=new AuthSessionController(auth,true,async()=>profile,undefined,{timeoutMs:10000});const pending=controller.start();controller.stop();await pending;assert.equal(controller.snapshot().status,'loading');
});
