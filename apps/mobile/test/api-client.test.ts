import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient, ApiFailure } from '../src/api/client';

const config = { environment: 'development' as const, apiBaseUrl: 'http://127.0.0.1:8787/api/v1' };
const valid = (x: unknown): x is { status: string } => !!x && typeof x === 'object' && (x as { status?: unknown }).status === 'ok';
const failure = (kind: string) => (e: unknown) => e instanceof ApiFailure && e.kind === kind;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('GET uses the versioned base address and validates its response', async () => {
  let target: unknown;
  const client = createApiClient(config, (async (url) => { target = url; return json({ status: 'ok' }); }) as typeof fetch);
  assert.deepEqual(await client.getJson('/health', valid), { status: 'ok' });
  assert.equal(target, config.apiBaseUrl + '/health');
});
test('unconfigured address and paths escaping the API never call fetch', async () => {
  let called = false;
  const fetcher = (async () => { called = true; return json({ status: 'ok' }); }) as typeof fetch;
  await assert.rejects(createApiClient({ environment: 'development', apiBaseUrl: null }, fetcher).getJson('/health', valid), failure('unconfigured'));
  for (const path of ['/../notes', '//other-host/health', '/%2e%2e/notes', '/health?token=x']) {
    await assert.rejects(createApiClient(config, fetcher).getJson(path, valid), failure('invalid-path'));
  }
  assert.equal(called, false);
});
test('HTTP failure, HTML and invalid response shape stay failures', async () => {
  await assert.rejects(createApiClient(config, (async () => json({}, 503)) as typeof fetch).getJson('/health', valid), failure('http'));
  await assert.rejects(createApiClient(config, (async () => new Response('<html>error</html>')) as typeof fetch).getJson('/health', valid), failure('invalid-response'));
  await assert.rejects(createApiClient(config, (async () => json({ status: 'wrong' })) as typeof fetch).getJson('/health', valid), failure('invalid-response'));
});
const pending = ((_url, options) => new Promise<Response>((_resolve, reject) => {
  options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
})) as typeof fetch;
test('timeout ends the request', async () => {
  await assert.rejects(createApiClient(config, pending).getJson('/health', valid, { timeoutMs: 5 }), failure('timeout'));
});
test('caller cancellation remains distinct from a network error', async () => {
  const controller = new AbortController();
  const request = createApiClient(config, pending).getJson('/health', valid, { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, failure('cancelled'));
});
