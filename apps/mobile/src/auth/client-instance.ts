import type { RuntimeConfig } from "../config/runtime";
// Personal does not bootstrap a hosted account or configure an application server.
export function getAuthRuntimeConfig(): RuntimeConfig | null { return null; }
