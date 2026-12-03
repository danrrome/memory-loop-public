import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRuntimeConfig } from '../src/config/runtime';

test('absent server stays unconfigured rather than connecting to a personal host', () => {
  const config = parseRuntimeConfig({ environment: 'development' });
  assert.equal(config.apiBaseUrl, null);
  assert.equal(config.supabaseUrl, null);
  assert.equal(config.supabasePublishableKey, null);
});
test('Supabase Auth requires a paired HTTPS URL and public key', () => {
  const config = parseRuntimeConfig({
    environment: 'development',
    apiBaseUrl: 'http://127.0.0.1:8787/api/v1',
    supabaseUrl: 'https://memory-loop-test.supabase.co/',
    supabasePublishableKey: 'sb_publishable_test-key',
  });
  assert.equal(config.supabaseUrl, 'https://memory-loop-test.supabase.co');
  assert.equal(config.supabasePublishableKey, 'sb_publishable_test-key');
  const invalid = [
    { supabaseUrl: 'https://memory-loop-test.supabase.co' },
    { supabasePublishableKey: 'sb_publishable_test-key' },
    { supabaseUrl: 'http://auth.example.org', supabasePublishableKey: 'sb_publishable_test-key' },
    { supabaseUrl: 'https://auth.example.org/path', supabasePublishableKey: 'sb_publishable_test-key' },
    { supabaseUrl: 'https://auth.example.org', supabasePublishableKey: 'service_role-secret' },
    { supabaseUrl: 'https://auth.example.org', supabasePublishableKey: 'sb_secret_never-client' },
  ];
  for (const extra of invalid) {
    assert.throws(() => parseRuntimeConfig({ environment: 'development', ...extra }));
  }
  assert.throws(() => parseRuntimeConfig({
    environment: 'production',
    supabaseUrl: 'http://127.0.0.1:54321',
    supabasePublishableKey: 'sb_publishable_local',
  }));
});
test('local emulator and HTTPS production addresses are normalized', () => {
  assert.equal(parseRuntimeConfig({ environment: 'development', apiBaseUrl: 'http://10.0.2.2:8787/api/v1/' }).apiBaseUrl, 'http://10.0.2.2:8787/api/v1');
  const production = parseRuntimeConfig({
    environment: 'production',
    apiBaseUrl: 'https://api.example.org/api/v1',
    supabaseUrl: 'https://memory-loop.supabase.co',
    supabasePublishableKey: 'sb_publishable_production-key',
  });
  assert.equal(production.apiBaseUrl, 'https://api.example.org/api/v1');
});
test('production HTTP, credentials, query data and nonlocal development HTTP are rejected', () => {
  for (const apiBaseUrl of ['http://127.0.0.1/api/v1', 'https://name:pass@example.org/api/v1', 'https://example.org/api/v1?token=x', 'https://example.org/api/v1#token']) {
    assert.throws(() => parseRuntimeConfig({ environment: 'production', apiBaseUrl }));
  }
  assert.throws(() => parseRuntimeConfig({ environment: 'development', apiBaseUrl: 'http://example.org/api/v1' }));
  assert.throws(() => parseRuntimeConfig({ environment: 'production', apiBaseUrl: 'https://api.example.org/api/v1' }));
});
