import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmationCodeFromParams, confirmEmailAndBootstrap, EmailConfirmationError } from '../src/auth/confirmation';
import { establishProductSession, SessionBootstrapError, type ProductProfile } from '../src/auth/session-api';
import { parseRuntimeConfig } from '../src/config/runtime';

const profile: ProductProfile = {
  id: '4f392fc9-52dc-4a2a-9fb8-b5a0a7ac1234',
  version: 1, onboarding_completed: true,
  display_name: 'Ученик',
  interface_language: 'ru',
  translation_language: 'ru',
  study_languages: ['en'],
  study_time_zone: 'Europe/London',
};

test('callback accepts one PKCE code and rejects provider errors or tokens in the URL', () => {
  assert.equal(confirmationCodeFromParams({ code: 'single-use-code' }), 'single-use-code');
  assert.throws(() => confirmationCodeFromParams({}), { code: 'INVALID_LINK' });
  assert.throws(() => confirmationCodeFromParams({ error: 'access_denied', code: 'x' }), { code: 'INVALID_LINK' });
  assert.throws(() => confirmationCodeFromParams({ access_token: 'token', code: 'x' }), { code: 'INVALID_LINK' });
  assert.throws(() => confirmationCodeFromParams({ refresh_token: 'token', code: 'x' }), { code: 'INVALID_LINK' });
  assert.throws(() => confirmationCodeFromParams({ code: 'x'.repeat(2049) }), { code: 'INVALID_LINK' });
});

test('confirmation exchanges the code once then bootstraps the server profile', async () => {
  const steps: string[] = [];
  const result = await confirmEmailAndBootstrap('single-use-code', async code => {
    steps.push(`exchange:${code}`); return { accessToken: 'verified-access-token-123456' };
  }, async accessToken => {
    steps.push(`bootstrap:${accessToken}`); return profile;
  });
  assert.deepEqual(result, profile);
  assert.deepEqual(steps, ['exchange:single-use-code', 'bootstrap:verified-access-token-123456']);
});

test('provider failure is generic and does not include the callback code', async () => {
  const code = 'secret-one-time-code';
  await assert.rejects(confirmEmailAndBootstrap(code, async () => { throw Error(code); }, async () => profile), error => {
    assert.ok(error instanceof EmailConfirmationError);
    assert.equal(error.message.includes(code), false);
    return true;
  });
});

test('server session bootstrap sends only the signed bearer token and validates the profile', async () => {
  const config = parseRuntimeConfig({ environment: 'development', apiBaseUrl: 'http://127.0.0.1:8787/api/v1' });
  let seen: RequestInit | undefined;
  const result = await establishProductSession(config, 'verified-access-token-123456', async (input, init) => {
    assert.equal(input, 'http://127.0.0.1:8787/api/v1/auth/session');
    seen = init;
    return new Response(JSON.stringify(profile), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  assert.deepEqual(result, profile);
  assert.equal(seen?.method, 'POST');
  assert.equal((seen?.headers as Record<string, string>).Authorization, 'Bearer verified-access-token-123456');
  assert.equal(seen?.body, undefined);
});

test('unconfigured server, revoked session and invalid profile are safe failures', async () => {
  await assert.rejects(establishProductSession(parseRuntimeConfig({ environment: 'development' }), 'verified-access-token-123456'),
    { code: 'UNCONFIGURED' });
  const config = parseRuntimeConfig({ environment: 'development', apiBaseUrl: 'http://127.0.0.1:8787/api/v1' });
  await assert.rejects(establishProductSession(config, 'verified-access-token-123456', async () => new Response('', { status: 401 })),
    { code: 'SESSION_REJECTED' });
  await assert.rejects(establishProductSession(config, 'verified-access-token-123456', async () => new Response('<html/>', {
    status: 200, headers: { 'content-type': 'text/html' },
  })), error => error instanceof SessionBootstrapError && error.code === 'INVALID_RESPONSE');
});
