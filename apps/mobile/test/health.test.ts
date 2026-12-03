import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { checkHealth } from '../src/api/health';

test('health reaches a real local HTTP server and ignores unrelated fields', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'ok', api_version: 'v1', extra: 'not exposed' }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    const result = await checkHealth({ environment: 'development', apiBaseUrl: 'http://127.0.0.1:' + address.port + '/api/v1' });
    assert.deepEqual(result, { status: 'ok', api_version: 'v1' });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
