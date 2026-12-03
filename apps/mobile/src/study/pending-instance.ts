import { getAuthRuntimeConfig } from "../auth/client-instance";
import { createDeviceSessionStorage } from "../auth/secure-session-storage";
import { createPendingStorage } from "./pending-storage";
let current: ReturnType<typeof createPendingStorage> | undefined;
export function getPendingReviewStore() {
  if (!current) {
    const c = getAuthRuntimeConfig();
    current = createPendingStorage(
      createDeviceSessionStorage("study-pending-v1"),
      `${c?.environment}|${c?.apiBaseUrl}|${c?.supabaseUrl}`,
    );
  }
  return current;
}
