import test from 'node:test';
import assert from 'node:assert/strict';
import { exchangeRecoveryCode, PasswordResetError, requestPasswordReset, updatePassword } from '../src/auth/password-reset';

test('reset request normalizes email and returns the same response for unknown accounts', async () => {
  let request: unknown;
  const message = await requestPasswordReset(async (email, redirectTo) => {
    request = { email, redirectTo };
    return {}; // Supabase does not indicate whether the address exists.
  }, ' Learner@Example.Test ', 'memoryloop://auth/callback?type=recovery');
  assert.deepEqual(request, { email: 'learner@example.test', redirectTo: 'memoryloop://auth/callback?type=recovery' });
  assert.equal(message, 'Если адрес зарегистрирован, мы отправили письмо с инструкциями.');
});

test('invalid email is rejected before contacting the provider', async () => {
  let called = false;
  await assert.rejects(requestPasswordReset(async () => { called = true; return {}; }, 'not-an-email', 'memoryloop://auth/callback'),
    { code: 'INVALID_EMAIL' });
  assert.equal(called, false);
});

test('provider failure is generic and does not expose account or provider details', async () => {
  const detail = 'user missing: learner@example.test';
  await assert.rejects(requestPasswordReset(async () => { throw new Error(detail); }, 'learner@example.test',
    'memoryloop://auth/callback'), error => {
    assert.ok(error instanceof PasswordResetError);
    assert.equal(error.code, 'REQUEST_FAILED');
    assert.equal(error.message.includes(detail), false);
    assert.equal(error.message.includes('learner@example.test'), false);
    return true;
  });
  await assert.rejects(requestPasswordReset(async () => ({ error: Object.assign(new Error('429 over_request_rate_limit'), { status: 429 }) }),
    'learner@example.test', 'memoryloop://auth/callback'), error => {
    assert.ok(error instanceof PasswordResetError);
    assert.equal(error.code, 'REQUEST_FAILED');
    assert.equal(error.message.includes('429'), false);
    return true;
  });
});

test('new password is validated and sent through the authenticated provider session', async () => {
  let received = '';
  await updatePassword(async password => { received = password; return {}; }, 'long-password-123', 'long-password-123');
  assert.equal(received, 'long-password-123');
  await assert.rejects(updatePassword(async () => ({}), 'short', 'short'), { code: 'INVALID_PASSWORD' });
  await assert.rejects(updatePassword(async () => ({}), 'long-password-123', 'different-password'), { code: 'PASSWORD_MISMATCH' });
});

test('password update errors never expose provider details', async () => {
  const detail = 'password leaked by provider';
  await assert.rejects(updatePassword(async () => { throw new Error(detail); }, 'long-password-123', 'long-password-123'), error => {
    assert.ok(error instanceof PasswordResetError);
    assert.equal(error.code, 'UPDATE_FAILED');
    assert.equal(error.message.includes(detail), false);
    return true;
  });
});

test('recovery exchanges only a bounded PKCE code and requires an access session', async () => {
  assert.equal(await exchangeRecoveryCode('one-time-code', async code => ({ accessToken: `valid-access-token-for:${code}` })), true);
  await assert.rejects(exchangeRecoveryCode('x'.repeat(2049), async () => ({ accessToken: 'valid-access-token-123456' })),
    { code: 'INVALID_RECOVERY_LINK' });
  await assert.rejects(exchangeRecoveryCode('one-time-code', async () => ({ error: new Error('provider detail') })),
    { code: 'INVALID_RECOVERY_LINK' });
});
