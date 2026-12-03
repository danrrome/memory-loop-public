import { parseRuntimeConfig, type RuntimeConfig } from '../config/runtime';

export type FailureKind = 'unconfigured' | 'invalid-path' | 'network' | 'timeout' | 'cancelled' | 'http' | 'invalid-response';
export class ApiFailure extends Error {
  constructor(public kind: FailureKind, public status?: number) {
    // Не сохраняем URL, токен или сырой ответ в сообщении ошибки.
    super('The request could not be completed.');
    this.name = 'ApiFailure';
  }
}
type Options = { signal?: AbortSignal; timeoutMs?: number };

/** GET-клиент каркаса. Оценки не повторяются автоматически через этот слой. */
export function createApiClient(input: RuntimeConfig, fetcher: typeof fetch = fetch) {
  const config = parseRuntimeConfig(input);
  return {
    async getJson<T>(path: string, validate: (value: unknown) => value is T, options: Options = {}): Promise<T> {
      if (!config.apiBaseUrl) throw new ApiFailure('unconfigured');
      if (!/^\/[A-Za-z0-9/_-]+$/.test(path) || path.includes('//')) throw new ApiFailure('invalid-path');
      const timeout = options.timeoutMs ?? 10_000;
      if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60_000) throw new ApiFailure('invalid-path');
      if (options.signal?.aborted) throw new ApiFailure('cancelled');
      const controller = new AbortController();
      let timedOut = false;
      const cancel = () => controller.abort();
      options.signal?.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
      try {
        const response = await fetcher(config.apiBaseUrl + path, {
          method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal, redirect: 'error',
        });
        if (!response.ok) throw new ApiFailure('http', response.status);
        if (response.url && new URL(response.url).origin !== new URL(config.apiBaseUrl).origin) {
          throw new ApiFailure('invalid-response');
        }
        if (!/^application\/json\b/i.test(response.headers.get('content-type') || '')) throw new ApiFailure('invalid-response');
        if (Number(response.headers.get('content-length')) > 1_048_576) throw new ApiFailure('invalid-response');
        const text = await response.text();
        if (controller.signal.aborted) throw new ApiFailure(timedOut ? 'timeout' : 'cancelled');
        if (text.length > 1_048_576) throw new ApiFailure('invalid-response');
        let value: unknown;
        try { value = JSON.parse(text); } catch { throw new ApiFailure('invalid-response'); }
        if (!validate(value)) throw new ApiFailure('invalid-response');
        return value;
      } catch (error) {
        if (timedOut) throw new ApiFailure('timeout');
        if (options.signal?.aborted) throw new ApiFailure('cancelled');
        if (error instanceof ApiFailure) throw error;
        throw new ApiFailure('network');
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
      }
    },
  };
}
