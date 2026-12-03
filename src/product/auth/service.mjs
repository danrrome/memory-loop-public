import { rejectDeletedIdentity } from "../privacy/ledger.mjs";
import { passwordReverification } from "./reauthenticate.mjs";
import { ProductAuthError, productAuthConfig, productReleaseConfig } from "./config.mjs";
import {
  createSupabaseTokenVerifier,
  fetchConfirmedSupabaseUser,
} from "./jwt.mjs";
import {
  establishProductSession,
  getActiveProductSession,
  revokeProductSession,
} from "./accounts.mjs";
import { createVerifiedUserContext } from "../user-context.mjs";

export function createProductAuthService({
  pool,
  env = process.env,
  config = productAuthConfig(env),
  fetcher = fetch,
  verifyToken,
} = {}) {
  const release = productReleaseConfig(env);
  const originalVerify =
    verifyToken || createSupabaseTokenVerifier(config, { fetcher });
  const verify = async (token) => {
    const identity = await originalVerify(token);
    if (release.audience === "owner_test" && identity.subject !== release.ownerSubject)
      throw new ProductAuthError("OWNER_TEST_ONLY");
    if (env.PRODUCT_ACCOUNT_DELETION_ENABLED === "true")
      await rejectDeletedIdentity(identity, env.PRODUCT_DELETION_LEDGER_ROOT);
    return identity;
  };
  return Object.freeze({
    reauthenticate: passwordReverification(config, verify, fetcher),
    async verifyAccessToken(accessToken, { confirmed = false } = {}) {
      const identity = await verify(accessToken);
      return confirmed
        ? {
            ...identity,
            ...(await fetchConfirmedSupabaseUser(
              accessToken,
              identity,
              config,
              { fetcher },
            )),
          }
        : identity;
    },
    async establishSession(accessToken) {
      const identity = await verify(accessToken);
      const providerUser = await fetchConfirmedSupabaseUser(
        accessToken,
        identity,
        config,
        { fetcher },
      );
      return establishProductSession(pool, { ...identity, ...providerUser });
    },
    async getProfile(accessToken) {
      const identity = await verify(accessToken);
      return getActiveProductSession(pool, identity);
    },
    async revokeSession(accessToken) {
      const identity = await verify(accessToken);
      return revokeProductSession(pool, identity);
    },
    async resolveUser(accessToken) {
      const identity = await verify(accessToken);
      const profile = await getActiveProductSession(pool, identity);
      return createVerifiedUserContext({ userId: profile.id, ...identity });
    },
  });
}
