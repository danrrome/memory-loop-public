import { randomUUID } from "node:crypto";
import { ProductAuthError } from "./config.mjs";
import {
  withIdentityTransaction,
  setRequestOwner,
} from "../user-transaction.mjs";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertProvisionableIdentity(identity, now = Date.now()) {
  if (
    !identity ||
    typeof identity.issuer !== "string" ||
    !identity.issuer ||
    !uuidPattern.test(String(identity.subject)) ||
    !uuidPattern.test(String(identity.sessionId)) ||
    typeof identity.emailConfirmedAt !== "string" ||
    !Number.isFinite(Date.parse(identity.emailConfirmedAt)) ||
    typeof identity.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(identity.expiresAt)) ||
    Date.parse(identity.expiresAt) <= now
  ) {
    throw new ProductAuthError("INVALID_AUTH_IDENTITY");
  }
}

async function selectAccount(client, userId, sessionId) {
  const {
    rows: [row],
  } = await client.query(
    `
    SELECT u.id::text AS id, p.version, p.display_name, p.onboarding_completed,
      s.interface_language, s.translation_language, s.study_languages,
      s.study_timezone, s.day_start_hour
    FROM product.users u
    JOIN product.profiles p ON p.user_id=u.id
    JOIN product.user_settings s ON s.user_id=u.id
    JOIN product.sessions ps ON ps.user_id=u.id
    WHERE u.id=$1 AND ps.provider_session_id=$2 AND ps.revoked_at IS NULL AND ps.expires_at > now()
  `,
    [userId, sessionId],
  );
  if (!row) throw new ProductAuthError("SESSION_UNAVAILABLE");
  return {
    id: row.id,
    version: row.version,
    display_name: row.display_name,
    onboarding_completed: row.onboarding_completed,
    interface_language: row.interface_language,
    translation_language: row.translation_language,
    study_languages: row.study_languages,
    study_time_zone: row.study_timezone,
  };
}

/** Create the internal account on the first verified login; never persist provider tokens or email. */
export async function establishProductSession(
  pool,
  identity,
  { now = Date.now } = {},
) {
  assertProvisionableIdentity(identity, now());
  return withIdentityTransaction(pool, identity, async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",
      [identity.issuer, identity.subject],
    );
    if (
      (
        await client.query(
          "SELECT 1 FROM product.account_deletions WHERE identity_hash=current_setting('memory_loop.identity_hash',true)",
        )
      ).rowCount
    )
      throw new ProductAuthError("ACCOUNT_UNAVAILABLE");
    const proposedId = randomUUID();
    await client.query(
      `INSERT INTO product.users (id,auth_issuer,auth_subject)
      VALUES ($1,$2,$3) ON CONFLICT (auth_issuer,auth_subject) DO NOTHING`,
      [proposedId, identity.issuer, identity.subject],
    );

    const {
      rows: [account],
    } = await client.query(
      `SELECT id,status FROM product.users
      WHERE auth_issuer=$1 AND auth_subject=$2 FOR SHARE`,
      [identity.issuer, identity.subject],
    );
    if (!account || account.status !== "active")
      throw new ProductAuthError("ACCOUNT_UNAVAILABLE");
    await setRequestOwner(client, account.id);

    await client.query(
      `INSERT INTO product.profiles (user_id)
      VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [account.id],
    );
    await client.query(
      `INSERT INTO product.user_settings (user_id)
      VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [account.id],
    );

    const session = await client.query(
      `INSERT INTO product.sessions
        (auth_issuer,provider_session_id,user_id,expires_at)
      VALUES ($1,$2,$3,$4)
      ON CONFLICT (auth_issuer,provider_session_id) DO UPDATE
        SET last_seen_at=now(), expires_at=GREATEST(product.sessions.expires_at,EXCLUDED.expires_at)
        WHERE product.sessions.user_id=EXCLUDED.user_id AND product.sessions.revoked_at IS NULL
      RETURNING provider_session_id`,
      [identity.issuer, identity.sessionId, account.id, identity.expiresAt],
    );
    if (session.rowCount !== 1)
      throw new ProductAuthError("SESSION_UNAVAILABLE");
    return selectAccount(client, account.id, identity.sessionId);
  });
}

/** Resolve only an active, unexpired internal session for the verified provider identity. */
export async function getActiveProductSession(
  pool,
  identity,
  { now = Date.now } = {},
) {
  if (
    !identity ||
    typeof identity.issuer !== "string" ||
    !uuidPattern.test(String(identity.subject)) ||
    !uuidPattern.test(String(identity.sessionId)) ||
    !Number.isFinite(Date.parse(identity.expiresAt)) ||
    Date.parse(identity.expiresAt) <= now()
  ) {
    throw new ProductAuthError("INVALID_AUTH_IDENTITY");
  }
  return withIdentityTransaction(
    pool,
    identity,
    async (client) => {
      const {
        rows: [account],
      } = await client.query(
        `SELECT u.id::text AS id, u.status
      FROM product.users u JOIN product.sessions ps ON ps.user_id=u.id
      WHERE u.auth_issuer=$1 AND u.auth_subject=$2 AND ps.auth_issuer=$1
        AND ps.provider_session_id=$3 AND ps.revoked_at IS NULL
        AND ps.expires_at > now()`,
        [identity.issuer, identity.subject, identity.sessionId],
      );
      if (!account || account.status !== "active")
        throw new ProductAuthError("SESSION_UNAVAILABLE");
      await setRequestOwner(client, account.id);
      return selectAccount(client, account.id, identity.sessionId);
    },
    { readOnly: true },
  );
}

/** Revoke only the current verified provider session; repeating logout is harmless. */
export async function revokeProductSession(pool, identity) {
  if (
    !identity ||
    typeof identity.issuer !== "string" ||
    !identity.issuer ||
    !uuidPattern.test(String(identity.subject)) ||
    !uuidPattern.test(String(identity.sessionId))
  ) {
    throw new ProductAuthError("INVALID_AUTH_IDENTITY");
  }
  return withIdentityTransaction(pool, identity, async (client) => {
    const {
      rows: [account],
    } = await client.query(
      "SELECT id FROM product.users WHERE auth_issuer=$1 AND auth_subject=$2",
      [identity.issuer, identity.subject],
    );
    if (!account) return false;
    await setRequestOwner(client, account.id);
    const result = await client.query(
      `UPDATE product.sessions ps
      SET revoked_at=COALESCE(ps.revoked_at,now())
      FROM product.users u
      WHERE ps.auth_issuer=$1 AND ps.provider_session_id=$3
        AND ps.user_id=u.id AND u.auth_issuer=$1 AND u.auth_subject=$2
      RETURNING ps.provider_session_id`,
      [identity.issuer, identity.subject, identity.sessionId],
    );
    return result.rowCount === 1;
  });
}
