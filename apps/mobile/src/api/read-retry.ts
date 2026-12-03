// At most two retries within the caller's total deadline. Never used for writes.
export async function retryRead<T>(
  read: () => Promise<T>,
  signal: AbortSignal,
  eligible: (e: unknown) => boolean,
  delays = [250, 750],
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (signal.aborted || attempt >= delays.length || !eligible(error))
        throw error;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, delays[attempt]);
        signal.addEventListener("abort", done, { once: true });
        if (signal.aborted) done();
      });
      if (signal.aborted) throw error;
    }
  }
}
