import { authRequestSignal, withAuthDeadline } from "./deadline";
import { createClient } from "@supabase/supabase-js";
import type { RuntimeConfig } from "../config/runtime";
import { authStorageNamespace } from "./storage-namespace";

export type AuthStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export function supabaseAuthOptions(
  storage?: AuthStorage,
  environment = "development",
  storageKey = `memory-loop-${environment}-auth-v1`,
) {
  return {
    flowType: "pkce" as const,
    detectSessionInUrl: false,
    persistSession: Boolean(storage),
    autoRefreshToken: Boolean(storage),
    storageKey,
    ...(storage ? { storage } : {}),
  };
}

/** Supabase is optional in local builds; secrets never belong in Expo config. */
export function createSupabaseAuthClient(
  config: RuntimeConfig,
  storage?: AuthStorage,
) {
  if (!config.supabaseUrl && !config.supabasePublishableKey) return null;
  if (!config.supabaseUrl || !config.supabasePublishableKey) {
    throw new Error("Supabase Auth is not configured.");
  }
  return createClient(config.supabaseUrl, config.supabasePublishableKey, {
    global: {
      fetch: (input, init) => {
        // Keep cancellation alive while the SDK reads the response body too.
        const signal = authRequestSignal(12_000, init?.signal);
        return withAuthDeadline(fetch(input, { ...init, signal }));
      },
    },
    auth: supabaseAuthOptions(
      storage,
      config.environment,
      authStorageNamespace(config),
    ),
  });
}
