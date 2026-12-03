import { readRuntimeConfig } from "../config/instance";
import { createSupabaseAuthClient } from "./supabase";
import { createDeviceSessionStorage } from "./secure-session-storage";
import { type RuntimeConfig } from "../config/runtime";
import { authStorageNamespace } from "./storage-namespace";

let currentConfig: RuntimeConfig | null | undefined;
let currentClient: ReturnType<typeof createSupabaseAuthClient> | undefined;

export function getAuthRuntimeConfig(): RuntimeConfig | null {
  if (currentConfig !== undefined) return currentConfig;
  try {
    currentConfig = readRuntimeConfig();
  } catch {
    currentConfig = null;
  }
  return currentConfig;
}

/** One SDK instance keeps the PKCE verifier available while the confirmation link returns. */
export function getSupabaseAuthClient() {
  if (currentClient !== undefined) return currentClient;
  const config = getAuthRuntimeConfig();
  currentClient =
    config && config.supabaseUrl && config.supabasePublishableKey
      ? createSupabaseAuthClient(
          config,
          createDeviceSessionStorage(authStorageNamespace(config)),
        )
      : null;
  return currentClient;
}
