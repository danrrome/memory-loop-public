import test from 'node:test';
import assert from 'node:assert/strict';
import { revokeProductSession } from '../src/auth/session-api';
import { signOutCurrentDevice, type DeviceAuth } from '../src/auth/logout';
import { parseRuntimeConfig } from '../src/config/runtime';

const config = parseRuntimeConfig({ environment: 'development', apiBaseUrl: 'http://127.0.0.1:8787/api/v1' });

test('product logout revokes the bearer session without sending a body', async () => {
  let init: RequestInit | undefined;
  await revokeProductSession(config, 'valid-access-token-123456', async (input, request) => {
    assert.equal(input, 'http://127.0.0.1:8787/api/v1/auth/logout');
    init = request;
    return new Response(JSON.stringify({ status: 'signed_out' }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  assert.equal(init?.method, 'POST');
  assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer valid-access-token-123456');
  assert.equal(init?.body, undefined);
});

test('invalid server session response is not treated as a confirmed revocation', async () => {
  await assert.rejects(revokeProductSession(config, 'valid-access-token-123456', async () => new Response('', { status: 401 })),
    { code: 'SESSION_REJECTED' });
  await assert.rejects(revokeProductSession(config, 'valid-access-token-123456', async () => new Response('not-json', {
    status: 200, headers: { 'content-type': 'application/json' },
  })), { code: 'INVALID_RESPONSE' });
});

function authDouble(options: {
  token?: string | null; readError?: unknown; signOutError?: unknown; throwsOnRead?: boolean;
  order?: string[];
} = {}): DeviceAuth {
  return {
    async getSession() {
      options.order?.push('read');
      if (options.throwsOnRead) throw Error('secure storage failed');
      return { data: { session: options.token ? { access_token: options.token } : null }, error: options.readError };
    },
    async signOut(scope) {
      options.order?.push('local');
      assert.deepEqual(scope, { scope: 'local' });
      return { error: options.signOutError };
    },
  };
}

test('revokes on the server before clearing local credentials', async () => {
  const order: string[] = [];
  const result = await signOutCurrentDevice(authDouble({ token: 'saved-access-token-123456', order }), async token => {
    order.push(`revoke:${token}`);
  });
  assert.deepEqual(order, ['read', 'revoke:saved-access-token-123456', 'local']);
  assert.deepEqual(result, { serverRevoked: true, localSignedOut: true });
});

test('server outage does not prevent a local sign-out', async () => {
  const result = await signOutCurrentDevice(authDouble({ token: 'saved-access-token-123456' }), async () => {
    throw Error('private server detail');
  });
  assert.deepEqual(result, { serverRevoked: false, localSignedOut: true });
});

test('storage read failure still tries to remove the local session', async () => {
  const order: string[] = [];
  const result = await signOutCurrentDevice(authDouble({ throwsOnRead: true, order }), async () => assert.fail('no token to revoke'));
  assert.deepEqual(order, ['read', 'local']);
  assert.deepEqual(result, { serverRevoked: false, localSignedOut: true });
});

test('local storage removal failure is reported even after the server revoked the session', async () => {
  const result = await signOutCurrentDevice(authDouble({ token: 'saved-access-token-123456', signOutError: Error('private storage error') }), async () => {});
  assert.deepEqual(result, { serverRevoked: true, localSignedOut: false });
});
