import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

// Только синтетический health: нет базы, входа, карточек или доступа к файлам.
export function createHealthServer({ mode = 'healthy' } = {}) {
  return createServer((request, response) => {
    const origin = request.headers.origin;
    if (['http://127.0.0.1:8081', 'http://localhost:8081'].includes(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
    }
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Accept');
      response.writeHead(204).end(); return;
    }
    if (request.method !== 'GET' || new URL(request.url, 'http://localhost').pathname !== '/api/v1/health') {
      response.writeHead(404).end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found', request_id: 'fixture' } })); return;
    }
    response.writeHead(mode === 'unavailable' ? 503 : 200);
    response.end(JSON.stringify(mode === 'invalid' ? { status: 'wrong' } : { status: 'ok', api_version: 'v1' }));
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.MOBILE_TEST_PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid test port.');
  createHealthServer({ mode: process.env.MOBILE_TEST_MODE }).listen(port, '127.0.0.1', () => {
    console.log('Synthetic health fixture listening on http://127.0.0.1:' + port + '/api/v1/health');
  });
}
