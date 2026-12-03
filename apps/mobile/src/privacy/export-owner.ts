import type { AuthenticatedClient } from "../api/authenticated-client";
/** Recheck after asynchronous file work, immediately before exposing a ZIP. */
export function assertExportOwner(
  api: AuthenticatedClient,
  owner: string,
  signal?: AbortSignal,
) {
  if (signal?.aborted || !api.canWrite(owner)) throw Error("Session changed");
}
