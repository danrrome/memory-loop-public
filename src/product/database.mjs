import pg from "pg";
import { isAbsolute } from "node:path";

export class ProductDatabaseError extends Error {
  constructor(code = "DATABASE_ERROR") {
    super("Product database operation failed.");
    this.name = "ProductDatabaseError";
    this.code = /^[A-Z0-9_]{1,40}$/.test(String(code))
      ? String(code)
      : "DATABASE_ERROR";
  }
}

export function productDatabaseConfig(env = process.env) {
  if (!env.PRODUCT_DATABASE_URL)
    throw new ProductDatabaseError("DATABASE_NOT_CONFIGURED");
  let url;
  try {
    url = new URL(env.PRODUCT_DATABASE_URL);
  } catch {
    throw new ProductDatabaseError("INVALID_DATABASE_CONFIG");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.username ||
    !url.hostname ||
    url.search ||
    url.hash
  ) {
    throw new ProductDatabaseError("INVALID_DATABASE_CONFIG");
  }
  let database, user, password;
  try {
    database = decodeURIComponent(url.pathname.slice(1));
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    throw new ProductDatabaseError("INVALID_DATABASE_CONFIG");
  }
  const socket = env.PRODUCT_DATABASE_SOCKET_DIR || null;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    !/^[a-z][a-z0-9_]{0,62}$/.test(database) ||
    (socket && (!local || !isAbsolute(socket)))
  ) {
    throw new ProductDatabaseError("INVALID_DATABASE_CONFIG");
  }
  const port = Number(url.port || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new ProductDatabaseError("INVALID_DATABASE_CONFIG");
  return {
    host: socket || url.hostname.replace(/^\[|\]$/g, ""),
    port,
    database,
    user,
    password,
    ssl: local ? false : { rejectUnauthorized: true },
    max: 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 1000,
    statement_timeout: 30000,
    query_timeout: 35000,
    options: "-c timezone=UTC",
    application_name: "memory-loop-product",
    allowExitOnIdle: true,
    // Сохраняем микросекунды PostgreSQL строкой, без глобальной смены парсеров.
    types: {
      getTypeParser: (oid, format) =>
        oid === 1184 ? (value) => value : pg.types.getTypeParser(oid, format),
    },
  };
}

export function createProductPool(env = process.env) {
  const pool = new pg.Pool(productDatabaseConfig(env));
  // Ошибка idle-соединения не должна стать необработанным исключением с деталями запроса.
  pool.on("error", () => {});
  return pool;
}

export async function withProductTransaction(
  pool,
  action,
  { readOnly = false, accountLock = null } = {},
) {
  const client = await pool.connect();
  let destroy = false;
  let committing = false;
  try {
    // Acquire before BEGIN: a REPEATABLE READ snapshot must not predate deletion.
    if (accountLock)
      await client.query(
        `SELECT pg_advisory_lock${accountLock.exclusive ? "" : "_shared"}(hashtext('account-lifecycle'),hashtext($1))`,
        [accountLock.userId],
      );
    await client.query(
      readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
    );
    const result = await action(client);
    committing = true;
    await client.query("COMMIT");
    return result;
  } catch (error) {
    if (committing && error && typeof error === "object")
      error.commitUncertain = true;
    try {
      await client.query("ROLLBACK");
    } catch {
      destroy = true;
    }
    throw error;
  } finally {
    if (accountLock)
      try {
        await client.query(
          `SELECT pg_advisory_unlock${accountLock.exclusive ? "" : "_shared"}(hashtext('account-lifecycle'),hashtext($1))`,
          [accountLock.userId],
        );
      } catch {
        destroy = true;
      }
    client.release(destroy);
  }
}

/** CLI этапа3 может писать только в отдельную локальную базу с именем *_test. */
export async function assertRehearsalDatabase(client) {
  const {
    rows: [row],
  } = await client.query(
    "SELECT current_database() AS name, host(inet_server_addr()) AS address",
  );
  if (
    !row.name.endsWith("_test") ||
    ![null, "127.0.0.1", "::1"].includes(row.address)
  ) {
    throw new ProductDatabaseError("REHEARSAL_DATABASE_REQUIRED");
  }
}
