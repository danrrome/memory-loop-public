import test from 'node:test';
import assert from 'node:assert/strict';
import { signInWithEmail, SignInFormError, validateSignIn, type SignInCredentials } from '../src/auth/login';
import type { ProductProfile } from '../src/auth/session-api';

const profile: ProductProfile = {
  id: '4f392fc9-52dc-4a2a-9fb8-b5a0a7ac1234', version: 1, onboarding_completed: true, display_name: 'Ученик',
  interface_language: 'ru', translation_language: 'ru', study_languages: ['en'], study_time_zone: 'Europe/London',
};

test('login trims email but allows existing provider passwords shorter than signup minimum', () => {
  assert.deepEqual(validateSignIn(' Learner@Example.Test ', '123456'), { email: 'learner@example.test', password: '123456' });
  assert.throws(() => validateSignIn('broken-email', 'password'), { code: 'INVALID_EMAIL' });
  assert.throws(() => validateSignIn('learner@example.test', ''), { code: 'INVALID_PASSWORD' });
});

test('successful login bootstraps the internal profile from the signed provider token', async () => {
  const calls: unknown[] = [];
  const result = await signInWithEmail(async (credentials: SignInCredentials) => {
    calls.push(credentials); return { accessToken: 'signed-access-token-123456' };
  }, async token => {
    calls.push(token); return profile;
  }, ' LEARNER@example.test ', '123456');
  assert.deepEqual(result, profile);
  assert.deepEqual(calls, [
    { email: 'learner@example.test', password: '123456' },
    'signed-access-token-123456',
  ]);
});

test('provider errors use one generic message and do not disclose email existence or provider details', async () => {
  const providerDetails = 'user already exists: learner@example.test';
  await assert.rejects(signInWithEmail(async () => ({ error: new Error(providerDetails) }), async () => profile,
    'learner@example.test', 'correct horse battery staple'), error => {
    assert.ok(error instanceof SignInFormError);
    assert.equal(error.code, 'SIGN_IN_FAILED');
    assert.equal(error.message.includes(providerDetails), false);
    assert.equal(error.message.includes('learner@example.test'), false);
    return true;
  });
  await assert.rejects(signInWithEmail(async () => ({ error: Object.assign(new Error('429 over_request_rate_limit'), { status: 429, code: 'over_request_rate_limit' }) }),
    async () => profile, 'learner@example.test', 'correct horse battery staple'), error => {
    assert.ok(error instanceof SignInFormError);
    assert.equal(error.code, 'SIGN_IN_FAILED');
    assert.equal(error.message.includes('429'), false);
    assert.equal(error.message.includes('over_request_rate_limit'), false);
    return true;
  });
});
