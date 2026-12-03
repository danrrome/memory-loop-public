import { objectOnly } from "../http.mjs";
import { ProductApiError } from "../errors.mjs";
export const AI_POLICY_VERSION = "2026-10-19";
export const needsAi = (job) =>
  ["audio", "image"].includes(job.kind) ||
  (job.kind === "dictionary" && job.payload?.mode === "ai");
export async function aiConsent(c, u) {
  const row = (
    await c.query(
      "SELECT external_ai_allowed,ai_consent_version,ai_consent_at FROM product.user_settings WHERE user_id=$1",
      [u.userId],
    )
  ).rows[0];
  return {
    external_ai:
      !!row?.external_ai_allowed &&
      row.ai_consent_version === AI_POLICY_VERSION,
    policy_version: AI_POLICY_VERSION,
    consented_at: row?.ai_consent_at
      ? new Date(row.ai_consent_at).toISOString()
      : null,
  };
}
export async function requireAiConsent(c, u) {
  if (!(await aiConsent(c, u)).external_ai)
    throw new ProductApiError("AI_CONSENT_REQUIRED");
}
export async function updateAiConsent(c, u, { body }) {
  objectOnly(
    body,
    ["external_ai", "policy_version"],
    ["external_ai", "policy_version"],
  );
  if (
    typeof body.external_ai !== "boolean" ||
    body.policy_version !== AI_POLICY_VERSION
  )
    throw new ProductApiError("INVALID_REQUEST");
  await c.query(
    "UPDATE product.user_settings SET external_ai_allowed=$2,ai_consent_version=$3,ai_consent_at=now(),updated_at=now() WHERE user_id=$1",
    [u.userId, body.external_ai, AI_POLICY_VERSION],
  );
  if (!body.external_ai)
    await c.query(
      "UPDATE product.jobs SET cancel_requested_at=COALESCE(cancel_requested_at,now()) WHERE user_id=$1 AND status IN ('queued','running') AND (kind IN ('audio','image') OR(kind='dictionary' AND payload->>'mode'='ai'))",
      [u.userId],
    );
  return aiConsent(c, u);
}
