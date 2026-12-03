export type DeviceAuth = {
  getSession(): Promise<{
    data: { session: { access_token: string } | null };
    error?: unknown;
  }>;
  signOut(options: { scope: "local" }): Promise<{ error?: unknown }>;
};

export type DeviceSignOutResult = {
  serverRevoked: boolean;
  localSignedOut: boolean;
  cacheCleared?: boolean;
};

/** Server revocation is best-effort; local sign-out always runs even when offline. */
export async function signOutCurrentDevice(
  auth: DeviceAuth,
  revoke: (accessToken: string) => Promise<unknown>,
): Promise<DeviceSignOutResult> {
  let accessToken: string | null = null;
  try {
    const current = await auth.getSession();
    if (!current.error)
      accessToken = current.data.session?.access_token || null;
  } catch {
    /* Still clear local credentials when the provider cannot read storage. */
  }

  let serverRevoked = false;
  if (accessToken) {
    try {
      await revoke(accessToken);
      serverRevoked = true;
    } catch {
      /* The provider token is still removed locally below. */
    }
  }

  let localSignedOut = false;
  try {
    const result = await auth.signOut({ scope: "local" });
    localSignedOut = !result.error;
  } catch {
    /* Caller reports that secure local storage did not confirm removal. */
  }
  return { serverRevoked, localSignedOut };
}
