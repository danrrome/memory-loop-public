import test from 'node:test';
import assert from 'node:assert/strict';
import { registerWithEmail, RegistrationFormError, validateRegistration, type SignUpInput } from '../src/auth/register';

test('registration normalizes email and requests a confirmation deep link', async () => {
  let request: SignUpInput | null = null;
  const result = await registerWithEmail(async input => { request = input; return { error: null }; },
    '  Learner@Example.Test ', 'correct horse battery staple', 'memoryloop-dev://auth/callback');
  assert.deepEqual(request, {
    email: 'learner@example.test',
    password: 'correct horse battery staple',
    options: { emailRedirectTo: 'memoryloop-dev://auth/callback' },
  });
  assert.match(result.message, /если этот адрес можно зарегистрировать/i);
});

test('invalid email and password are rejected before contacting Supabase', async () => {
  let calls = 0;
  const sender = async () => { calls += 1; return { error: null }; };
  assert.throws(() => validateRegistration('no-at-sign', 'long-enough-password'), { code: 'INVALID_EMAIL' });
  assert.throws(() => validateRegistration('learner@example.test', 'short'), { code: 'INVALID_PASSWORD' });
  await assert.rejects(registerWithEmail(sender, 'learner@example.test', 'x'.repeat(129), 'memoryloop://auth/callback'),
    { code: 'INVALID_PASSWORD' });
  assert.equal(calls, 0);
});

test('provider errors become a generic message instead of exposing account existence', async () => {
  const secretProviderText = 'already registered: learner@example.test, provider internal id 42';
  await assert.rejects(registerWithEmail(async () => ({ error: new Error(secretProviderText) }),
    'learner@example.test', 'correct horse battery staple', 'memoryloop://auth/callback'), error => {
    assert.ok(error instanceof RegistrationFormError);
    assert.equal(error.code, 'SIGNUP_FAILED');
    assert.equal(error.message.includes(secretProviderText), false);
    assert.equal(error.message.includes('learner@example.test'), false);
    return true;
  });
  await assert.rejects(registerWithEmail(async () => ({ error: Object.assign(new Error('429 over_email_send_rate_limit'), { status: 429 }) }),
    'learner@example.test', 'correct horse battery staple', 'memoryloop://auth/callback'), error => {
    assert.ok(error instanceof RegistrationFormError);
    assert.equal(error.code, 'SIGNUP_FAILED');
    assert.equal(error.message.includes('429'), false);
    assert.equal(error.message.includes('over_email_send_rate_limit'), false);
    return true;
  });
});
