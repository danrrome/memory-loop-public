import type { RuntimeConfig } from "../config/runtime";

/** Public endpoint identity, never credentials. Lossless encoding avoids collisions
 * and uses only characters accepted by native SecureStore keys. */
export function authStorageNamespace(config: RuntimeConfig): string {
  const identity = JSON.stringify([
    config.environment,
    config.supabaseUrl ? new URL(config.supabaseUrl).origin : null,
    config.apiBaseUrl ? config.apiBaseUrl.replace(/\/+$/, "") : null,
  ]);
  const encoded = Array.from(identity, (c) =>
    c.charCodeAt(0).toString(16).padStart(4, "0"),
  ).join("");
  return `memory-loop-${config.environment}-auth-v2-${encoded}`;
}
