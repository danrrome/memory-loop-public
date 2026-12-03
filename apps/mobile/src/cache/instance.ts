import { getPendingReviewStore } from "../study/pending-instance";
import { createCacheStore } from "./device-store";
import { OwnerCache } from "./owner-cache";
import { VerifiedSessionCache } from "./session-cache";
import { createDeviceSessionStorage } from "../auth/secure-session-storage";
import type { RuntimeConfig } from "../config/runtime";
export function createDisplayCache(config: RuntimeConfig | null) {
  const namespace = JSON.stringify([
    config?.environment,
    config?.apiBaseUrl,
    config?.supabaseUrl,
  ]);
  const cache = new OwnerCache(createCacheStore(), namespace);
  return {
    cache,
    session: new VerifiedSessionCache(
      cache,
      createDeviceSessionStorage("display-binding-v1"),
      namespace,
      (owner) => getPendingReviewStore().clear(owner),
    ),
  };
}
