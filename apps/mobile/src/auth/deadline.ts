/** A hung provider must not keep the entire app on its startup spinner.
 * TypeError is intentionally a transient network failure to the controller. */
export class AuthDeadlineError extends TypeError {
  constructor() {
    super("Authentication request did not complete.");
    this.name = "AuthDeadlineError";
  }
}

/** React Native's AbortSignal shim does not provide the browser-only static
 * timeout/any helpers. Build the signal using its supported controller API.
 * Keep it alive after headers so reading an Auth response body is bounded too. */
export function authRequestSignal(timeoutMs = 12_000, source?: AbortSignal | null) {
  const controller = new AbortController();
  const cancel = () => {
    clearTimeout(timer);
    source?.removeEventListener("abort", cancel);
    controller.abort();
  };
  const timer = setTimeout(cancel, timeoutMs);
  source?.addEventListener("abort", cancel, { once: true });
  if (source?.aborted) cancel();
  return controller.signal;
}
export function withAuthDeadline<T>(
  operation: PromiseLike<T>,
  { timeoutMs = 12_000, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let finished = false;
    // Only the first result may change state. Always release the timer/listener.
    const finish = (action: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      action();
    };
    const cancel = () => finish(() => reject(new AuthDeadlineError()));
    const timer = setTimeout(cancel, timeoutMs);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    // Attach BOTH handlers even after timeout so a late SDK rejection is consumed.
    Promise.resolve(operation).then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}
