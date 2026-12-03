import { uuidId } from "../http.mjs";
// Keep one connection until preparation/cleanup ends. Account deletion may revoke
// access immediately, then wait for physical writes to drain before deleting files.
export async function acquireAccountFiles(pool, userId, exclusive = false) {
  uuidId(userId);
  const c = await pool.connect();
  let released = false;
  try {
    await c.query(
      `SELECT pg_advisory_lock${exclusive ? "" : "_shared"}(hashtext('account-files'),hashtext($1))`,
      [userId],
    );
  } catch (e) {
    c.release(true);
    throw e;
  }
  return async () => {
    if (released) return;
    released = true;
    let destroy = false;
    try {
      await c.query(
        `SELECT pg_advisory_unlock${exclusive ? "" : "_shared"}(hashtext('account-files'),hashtext($1))`,
        [userId],
      );
    } catch {
      destroy = true;
    }
    c.release(destroy);
  };
}
