import test from 'node:test';
import assert from 'node:assert/strict';
import { registerWithEmail } from '../src/auth/register';
import { confirmEmailAndBootstrap } from '../src/auth/confirmation';
import { requestPasswordReset, exchangeRecoveryCode, updatePassword } from '../src/auth/password-reset';
import { AuthSessionController, type ProviderSession, type SupabaseAuthRuntime } from '../src/auth/session-controller';
import { establishProductSession, revokeProductSession, type ProductProfile } from '../src/auth/session-api';
import { signOutCurrentDevice } from '../src/auth/logout';
import { parseRuntimeConfig } from '../src/config/runtime';

const profile: ProductProfile = {
  id: '4f392fc9-52dc-4a2a-9fb8-b5a0a7ac1234', version: 1, onboarding_completed: true, display_name: 'Ученик',
  interface_language: 'ru', translation_language: 'ru', study_languages: ['en'], study_time_zone: 'Europe/London',
};
const config = parseRuntimeConfig({ environment: 'development', apiBaseUrl: 'http://127.0.0.1:8787/api/v1' });

function mockProductApi() {
  const activeTokens = new Set<string>();
  const requests: Array<{ path: string; authorization: string | null }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const authorization = new Headers(init?.headers).get('Authorization');
    requests.push({ path: url.pathname, authorization });
    const token = authorization?.replace(/^Bearer /, '') || '';
    if (url.pathname.endsWith('/auth/session')) {
      if (!activeTokens.has(token)) return new Response('', { status: 401 });
      return new Response(JSON.stringify(profile), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.endsWith('/auth/logout')) {
      activeTokens.delete(token);
      return new Response(JSON.stringify({ status: 'signed_out' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('', { status: 404 });
  };
  return { activeTokens, requests, fetcher };
}

function mockAuth(initial: ProviderSession | null = null) {
  let current = initial;
  let callback: ((event: string, session: ProviderSession | null) => void) | null = null;
  let localSignOuts = 0;
  const auth: SupabaseAuthRuntime = {
    async getSession() { return { data: { session: current } }; },
    onAuthStateChange(next) {
      callback = next;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    startAutoRefresh() {}, stopAutoRefresh() {},
    async signOut(options) {
      assert.deepEqual(options, { scope: 'local' });
      localSignOuts += 1;
      current = null;
      callback?.('SIGNED_OUT', null);
      return {};
    },
  };
  return {
    auth,
    localSignOutCount: () => localSignOuts,
    issue(event: string, token: string) {
      current = { access_token: token };
      callback?.(event, current);
    },
  };
}

async function settle() { await new Promise(resolve => setImmediate(resolve)); }

test('mocked email account completes registration, recovery, renewal, revocation and expiry handling', async () => {
  const backend = mockProductApi();
  const provider = mockAuth();
  const controller = new AuthSessionController(provider.auth, true,
    token => establishProductSession(config, token, backend.fetcher));
  await controller.start();
  assert.equal(controller.snapshot().status, 'signed-out');

  let confirmationRedirect = '';
  const registration = await registerWithEmail(async input => {
    confirmationRedirect = input.options.emailRedirectTo;
    return { error: null };
  }, ' Learner@Example.Test ', 'a-long-password-123', 'memoryloop://auth/callback');
  assert.equal(registration.email, 'learner@example.test');
  assert.equal(confirmationRedirect, 'memoryloop://auth/callback');

  backend.activeTokens.add('confirmed-provider-token-123456');
  const confirmed = await confirmEmailAndBootstrap('single-use-confirm-code', async code => {
    assert.equal(code, 'single-use-confirm-code');
    provider.issue('SIGNED_IN', 'confirmed-provider-token-123456');
    return { accessToken: 'confirmed-provider-token-123456' };
  }, token => establishProductSession(config, token, backend.fetcher));
  assert.equal(confirmed.id, profile.id);
  await settle();
  assert.equal(controller.snapshot().status, 'signed-in');

  let resetRedirect = '';
  const resetMessage = await requestPasswordReset(async (email, redirectTo) => {
    assert.equal(email, 'learner@example.test');
    resetRedirect = redirectTo;
    return {}; // Existing and unknown addresses intentionally have the same response.
  }, 'LEARNER@example.test', 'memoryloop://auth/callback?type=recovery');
  assert.equal(resetMessage, 'Если адрес зарегистрирован, мы отправили письмо с инструкциями.');
  assert.match(resetRedirect, /type=recovery/);

  backend.activeTokens.add('recovery-provider-token-123456');
  await exchangeRecoveryCode('single-use-recovery-code', async code => {
    assert.equal(code, 'single-use-recovery-code');
    provider.issue('PASSWORD_RECOVERY', 'recovery-provider-token-123456');
    return { accessToken: 'recovery-provider-token-123456' };
  });
  await settle();
  assert.equal(controller.snapshot().status, 'signed-in');
  assert.equal(controller.snapshot().passwordRecovery, true);

  let updatedPassword = '';
  await updatePassword(async password => {
    updatedPassword = password;
    provider.issue('USER_UPDATED', 'recovery-provider-token-123456');
    return {};
  }, 'new-long-password-456', 'new-long-password-456');
  assert.equal(updatedPassword, 'new-long-password-456');
  assert.equal(controller.snapshot().passwordRecovery, false);

  const logout = await signOutCurrentDevice(provider.auth,
    token => revokeProductSession(config, token, backend.fetcher));
  controller.forgetLocalSession();
  assert.deepEqual(logout, { serverRevoked: true, localSignedOut: true });
  assert.equal(controller.snapshot().status, 'signed-out');
  assert.equal(controller.snapshot().profile, null);
  assert.equal(provider.localSignOutCount(), 1);
  assert.ok(backend.requests.some(request => request.path.endsWith('/auth/logout')));

  // A saved but provider-revoked session cannot restore a product profile.
  const revokedProvider = mockAuth({ access_token: 'revoked-provider-token-123456' });
  const revokedController = new AuthSessionController(revokedProvider.auth, true,
    token => establishProductSession(config, token, backend.fetcher));
  await revokedController.start();
  await settle();
  assert.equal(revokedController.snapshot().status, 'signed-out');
  assert.equal(revokedProvider.localSignOutCount(), 1);

  // Expired refresh credentials are cleared rather than shown as a signed-in account.
  const expiredProvider = mockAuth();
  expiredProvider.auth.getSession = async () => ({ data: { session: null }, error: Object.assign(new Error('expired'), { status: 400 }) });
  const expiredController = new AuthSessionController(expiredProvider.auth, true, async () => profile);
  await expiredController.start();
  assert.equal(expiredController.snapshot().status, 'signed-out');
  assert.equal(expiredProvider.localSignOutCount(), 1);

  controller.stop();
  revokedController.stop();
  expiredController.stop();
});
