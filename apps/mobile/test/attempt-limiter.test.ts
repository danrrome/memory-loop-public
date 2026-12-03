import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthAttemptLimiter } from '../src/auth/attempt-limiter';

test('failed form attempts use increasing bounded cooldowns', () => {
  const limiter = new AuthAttemptLimiter();
  assert.equal(limiter.remainingSeconds(10_000), 0);
  assert.equal(limiter.recordFailure(10_000), 1);
  assert.equal(limiter.remainingSeconds(10_500), 1);
  assert.equal(limiter.remainingSeconds(11_000), 0);
  assert.equal(limiter.recordFailure(11_000), 2);
  assert.equal(limiter.recordFailure(13_000), 4);
  assert.equal(limiter.recordFailure(17_000), 8);
  assert.equal(limiter.recordFailure(25_000), 16);
  assert.equal(limiter.recordFailure(41_000), 30);
  assert.equal(limiter.recordFailure(71_000), 30);
});

test('a successful provider action clears the local cooldown', () => {
  const limiter = new AuthAttemptLimiter();
  limiter.recordFailure(10_000);
  limiter.recordFailure(11_000);
  assert.equal(limiter.remainingSeconds(11_000), 2);
  limiter.reset();
  assert.equal(limiter.remainingSeconds(11_000), 0);
  assert.equal(limiter.recordFailure(11_000), 1);
});
