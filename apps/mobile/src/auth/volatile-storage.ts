import type { AuthStorage } from "./storage-types";
/** The experimental web preview keeps sessions only until the page closes/reloads. */
export function createVolatileStorage(): AuthStorage {
  const records = new Map<string, string>();
  return {
    getItem: async (key) => records.get(key) ?? null,
    setItem: async (key, value) => {
      records.set(key, value);
    },
    removeItem: async (key) => {
      records.delete(key);
    },
  };
}
