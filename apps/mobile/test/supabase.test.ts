import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRuntimeConfig } from '../src/config/runtime';
import { createSupabaseAuthClient, supabaseAuthOptions, type AuthStorage } from '../src/auth/supabase';

const configured = () => parseRuntimeConfig({
  environment: 'development',
  supabaseUrl: 'https://memory-loop-test.supabase.co',
  supabasePublishableKey: 'sb_publishable_test-key',
});

test('provider is optional locally and no project is guessed', () => {
  assert.equal(createSupabaseAuthClient(parseRuntimeConfig({ environment: 'development' })), null);
});

test('provider client uses PKCE and only persists when secure storage is supplied', () => {
  const volatile = supabaseAuthOptions();
  assert.equal(volatile.flowType, 'pkce');
  assert.equal(volatile.detectSessionInUrl, false);
  assert.equal(volatile.persistSession, false);
  assert.equal(volatile.autoRefreshToken, false);
  const storage: AuthStorage = {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  };
  const persistent = supabaseAuthOptions(storage);
  assert.equal(persistent.persistSession, true);
  assert.equal(persistent.autoRefreshToken, true);
  assert.equal(persistent.storage, storage);
  assert.equal(persistent.storageKey, 'memory-loop-development-auth-v1');
});

test('provider client initializes with the public project config without a network call', () => {
  const client = createSupabaseAuthClient(configured());
  assert.ok(client);
  assert.equal(typeof client.auth.signUp, 'function');
  assert.equal(typeof client.auth.signInWithPassword, 'function');
});
