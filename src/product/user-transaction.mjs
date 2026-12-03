import { createHash } from "node:crypto";
import { withProductTransaction } from "./database.mjs";
import { assertRuntimeRole } from "./runtime-role.mjs";
import { assertVerifiedUserContext } from "./user-context.mjs";
import { ProductAuthError } from "./auth/config.mjs";

export async function setRequestOwner(client, userId) {
  await client.query("SELECT set_config('memory_loop.user_id',$1,true)", [
    userId,
  ]);
}

export function withIdentityTransaction(pool, identity, action, options = {}) {
  return withProductTransaction(
    pool,
    async (client) => {
      await assertRuntimeRole(client);
      await client.query(
        `SELECT set_config('memory_loop.user_id','',true),
      set_config('memory_loop.auth_issuer',$1,true),set_config('memory_loop.auth_subject',$2,true),
      set_config('memory_loop.session_id',$3,true),set_config('memory_loop.identity_hash',$4,true)`,
        [
          identity.issuer,
          identity.subject,
          identity.sessionId,
          createHash("sha256")
            .update(JSON.stringify([identity.issuer, identity.subject]))
            .digest("hex"),
        ],
      );
      return action(client);
    },
    options,
  );
}

export function withUserTransaction(pool, context, action, options = {}) {
  assertVerifiedUserContext(context);
  return withIdentityTransaction(
    pool,
    context,
    async (client) => {
      await setRequestOwner(client, context.userId);
      const { rows } = await client.query(
        `SELECT u.id FROM product.users u JOIN product.sessions s ON s.user_id=u.id
      WHERE u.id=$1 AND u.status='active' AND u.auth_issuer=$2 AND u.auth_subject=$3
        AND s.provider_session_id=$4 AND s.revoked_at IS NULL AND s.expires_at>now()
      ${options.readOnly ? "" : "FOR SHARE OF s"}`,
        [context.userId, context.issuer, context.subject, context.sessionId],
      );
      if (rows.length !== 1) throw new ProductAuthError("SESSION_UNAVAILABLE");
      return action(client);
    },
    {
      ...options,
      accountLock: {
        userId: context.userId,
        exclusive: !!options.exclusiveAccount,
      },
    },
  );
}
