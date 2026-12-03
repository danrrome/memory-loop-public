/** Small client-side backoff for repeated form submissions; provider limits remain authoritative. */
export class AuthAttemptLimiter {
  #failures = 0;
  #retryAfter = 0;

  remainingSeconds(now = Date.now()) {
    return Math.max(0, Math.ceil((this.#retryAfter - now) / 1000));
  }

  recordFailure(now = Date.now()) {
    this.#failures = Math.min(this.#failures + 1, 6);
    const waitMs = Math.min(30_000, 1000 * 2 ** (this.#failures - 1));
    this.#retryAfter = now + waitMs;
    return Math.ceil(waitMs / 1000);
  }

  reset() {
    this.#failures = 0;
    this.#retryAfter = 0;
  }
}
