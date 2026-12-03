import { createApiClient } from './client';
import type { RuntimeConfig } from '../config/runtime';
export type Health = { status: 'ok'; api_version: 'v1' };
const isHealth = (value: unknown): value is Health => !!value && typeof value === 'object' &&
  (value as Partial<Health>).status === 'ok' && (value as Partial<Health>).api_version === 'v1';
export async function checkHealth(config: RuntimeConfig, signal?: AbortSignal) {
  const value = await createApiClient(config).getJson('/health', isHealth, { signal });
  return { status: value.status, api_version: value.api_version };
}
