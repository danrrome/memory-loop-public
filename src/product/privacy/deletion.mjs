import { aiConsent } from "./consent.mjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, lstat, readFile, link, unlink } from "node:fs/promises";
import { join, isAbsolute, resolve, sep } from "node:path";
import { objectOnly, uuidId } from "../http.mjs";
import { ProductApiError } from "../errors.mjs";
export const RETAIN_DAYS = 35;
export const identityHash = (u) =>
  createHash("sha256")
    .update(JSON.stringify([u.issuer, u.subject]))
    .digest("hex");
const digest = (value) => createHash("sha256").update(value).digest("hex");
export function privacyConfig(env = process.env) {
  const enabled = env.PRODUCT_ACCOUNT_DELETION_ENABLED === "true",
    ledgerRoot = env.PRODUCT_DELETION_LEDGER_ROOT || null;
  if (enabled) {
    if (!isAbsolute(ledgerRoot || ""))
      throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
    for (const other of [
      env.PRODUCT_MEDIA_ROOT,
      env.PRODUCT_BACKUP_ROOT,
    ].filter(Boolean)) {
      const a = resolve(ledgerRoot),
        b = resolve(other);
      if (a === b || a.startsWith(b + sep) || b.startsWith(a + sep))
        throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
    }
  }
  return { enabled, ledgerRoot };
}
export async function recordDeletion(root, record) {
  if (!isAbsolute(root || ""))
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  uuidId(record.request_id);
  const path = join(root, record.identity_hash + ".json"),
    temporary = join(root, ".pending-" + randomUUID());
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(record) + "\n");
    await file.sync();
    await file.close();
    try {
      await link(temporary, path);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const old = JSON.parse(await readFile(path, "utf8"));
      if (
        old.user_id !== record.user_id ||
        old.identity_hash !== record.identity_hash ||
        old.request_id !== record.request_id
      )
        throw new ProductApiError("IDEMPOTENCY_CONFLICT");
    }
  } finally {
    await file.close().catch(() => {});
    await unlink(temporary).catch(() => {});
  }
  const directory = await open(root, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}
const deletionAvailable = (privacy) =>
  !!(privacy?.enabled && isAbsolute(privacy?.ledgerRoot || ""));
export async function privacyStatus(c, u, { privacy }) {
  return {
    ...(await aiConsent(c, u)),
    deletion_available: deletionAvailable(privacy),
    export_hours: 24,
    backup_days: 30,
    deletion_record_days: RETAIN_DAYS,
  };
}
export async function verifyDeletion(
  c,
  u,
  { body, privacy, authService, now },
) {
  objectOnly(body, ["email", "password"], ["email", "password"]);
  if (!deletionAvailable(privacy) || !authService?.reauthenticate)
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  await authService.reauthenticate(u, body.email, body.password);
  const token = randomBytes(32).toString("base64url"),
    expires = new Date(now.getTime() + 5 * 60000);
  await c.query("DELETE FROM product.deletion_challenges WHERE user_id=$1", [
    u.userId,
  ]);
  await c.query(
    "INSERT INTO product.deletion_challenges(token_hash,user_id,session_id,expires_at) VALUES($1,$2,$3,$4)",
    [digest(token), u.userId, u.sessionId, expires],
  );
  return { challenge: token, expires_at: expires.toISOString() };
}
export async function requestDeletion(c, u, { body, key, privacy, now }) {
  objectOnly(
    body,
    ["challenge", "confirmation"],
    ["challenge", "confirmation"],
  );
  uuidId(key);
  if (
    body.confirmation !== "DELETE" ||
    typeof body.challenge !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(body.challenge)
  )
    throw new ProductApiError("INVALID_REQUEST");
  if (!deletionAvailable(privacy))
    throw new ProductApiError("PRIVACY_NOT_CONFIGURED");
  const existing = (
    await c.query(
      "SELECT request_id FROM product.account_deletions WHERE user_id=$1",
      [u.userId],
    )
  ).rows[0];
  if (existing) {
    if (existing.request_id !== key) throw new ProductApiError("CONFLICT");
    return { status: "deletion_requested", request_id: key };
  }
  const verified = await c.query(
    "DELETE FROM product.deletion_challenges WHERE user_id=$1 AND session_id=$2 AND token_hash=$3 AND expires_at>$4 RETURNING user_id",
    [u.userId, u.sessionId, digest(body.challenge), now],
  );
  if (!verified.rowCount)
    throw new ProductApiError("REAUTHENTICATION_REQUIRED");
  const record = {
    version: 1,
    issuer: u.issuer,
    subject: u.subject,
    request_id: key,
    user_id: u.userId,
    identity_hash: identityHash(u),
    requested_at: now.toISOString(),
    retain_until: new Date(
      now.getTime() + RETAIN_DAYS * 86400000,
    ).toISOString(),
  };
  await c.query(
    "INSERT INTO product.account_deletions(request_id,user_id,identity_hash,requested_at,retain_until) VALUES($1,$2,$3,$4,$5)",
    [key, u.userId, record.identity_hash, now, record.retain_until],
  );
  // Check database constraints first; publish the durable intent before COMMIT.
  await recordDeletion(privacy.ledgerRoot, record);
  await c.query("UPDATE product.users SET status='deleting' WHERE id=$1", [
    u.userId,
  ]);
  await c.query(
    "UPDATE product.jobs SET cancel_requested_at=COALESCE(cancel_requested_at,$2) WHERE user_id=$1 AND status IN ('queued','running')",
    [u.userId, now],
  );
  await c.query(
    "UPDATE product.sessions SET revoked_at=COALESCE(revoked_at,$2) WHERE user_id=$1",
    [u.userId, now],
  );
  await c.query(
    "UPDATE product.client_sessions SET revoked_at=COALESCE(revoked_at,$2),vault=NULL WHERE user_id=$1",
    [u.userId, now],
  );
  return { status: "deletion_requested", request_id: key };
}
