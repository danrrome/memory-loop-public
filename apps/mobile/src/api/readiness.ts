import { createApiClient } from "./client";
import type { RuntimeConfig } from "../config/runtime";
import type { AuthSessionStatus } from "../auth/session-controller";

export type CollectionMode = "normal" | "owner" | "bootstrap" | "frozen";
export type RolloutPhase = CollectionMode | "idle" | "checking" | "failed";
export type Readiness = { ok: true; api_major: 1; write_mode: CollectionMode; schema_version: number; min_client_api: number; max_client_api: number };
export function isReadiness(value: unknown): value is Readiness {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Readiness>;
  return item.ok === true && item.api_major === 1 && Number.isInteger(item.schema_version) && Number(item.schema_version) > 0 &&
    Number.isInteger(item.min_client_api) && Number(item.min_client_api) > 0 && Number(item.min_client_api) <= 1 &&
    Number.isInteger(item.max_client_api) && Number(item.max_client_api) >= 1 &&
    ["normal", "owner", "bootstrap", "frozen"].includes(String(item.write_mode));
}
export async function checkReadiness(config: RuntimeConfig, signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  const value = await createApiClient(config, fetcher).getJson("/ready", isReadiness, { signal });
  return value.write_mode;
}

// An existing, fully onboarded offline collection remains usable. A new owner
// account must not mistake an empty pre-import database for its real collection.
export function collectionAccessible(status: AuthSessionStatus, phase: RolloutPhase, onboarded: boolean) {
  if (status === "signed-in") return phase === "normal" || phase === 'owner';
  return status === "offline" && onboarded && phase !== "bootstrap" && phase !== "frozen";
}
