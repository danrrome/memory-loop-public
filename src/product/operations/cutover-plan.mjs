import { randomUUID } from "node:crypto";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
export const readinessKeys = [
  "live_auth_verified",
  "https_verified",
  "bootstrap_mode_verified",
  "separate_auth_projects",
  "verified_owner",
  "privacy_contact_set",
  "backup_restore_verified",
  "fresh_rehearsal_verified",
  "web_verified",
  "chrome_verified",
  "firefox_verified",
  "legacy_retention_reviewed",
];
export const ownerReadinessKeys = [
  'live_auth_verified','https_verified','bootstrap_mode_verified','verified_owner',
  'backup_restore_verified','fresh_rehearsal_verified','native_bundle_verified',
  'native_flow_verified','typing_reviews_verified','legacy_retention_reviewed',
];
export function createCutoverPlan({
  environment = "production",
  owner,
  revision,
  sourceDigest,
  now = new Date(),
  scope = 'public',
} = {}) {
  if (
    environment !== "production" || !['public','owner_native'].includes(scope) ||
    !uuid.test(owner || "") ||
    !/^[a-f0-9]{40}$/.test(revision || "") ||
    !sha.test(sourceDigest || "")
  )
    throw Error("INVALID_CUTOVER_PLAN");
  return {
    format: "memory-loop-cutover-plan",
    version: scope === 'owner_native' ? 2 : 1,
    ...(scope === 'owner_native' ? {scope} : {}),
    id: randomUUID(),
    environment,
    source_database: "/opt/english-srs/data/english-srs.sqlite",
    source_media: "/opt/english-srs/data/media",
    owner,
    revision,
    rehearsal_source_digest: sourceDigest,
    created_at: now.toISOString(),
    phase: "prepared",
    readiness: Object.fromEntries((scope === 'owner_native' ? ownerReadinessKeys : readinessKeys).map((k) => [k, false])),
    events: [],
  };
}
export function cutoverBlockers(plan) {
  if (
    plan?.format !== "memory-loop-cutover-plan" ||
    !((plan.version === 1 && !plan.scope) || (plan.version === 2 && plan.scope === 'owner_native')) ||
    plan.environment !== "production" ||
    !uuid.test(plan.id || "") ||
    !sha.test(plan.rehearsal_source_digest || "") ||
    !Number.isFinite(Date.parse(plan.created_at)) ||
    !Array.isArray(plan.events) ||
    plan.events.length > 50 ||
    !uuid.test(plan.owner || "") ||
    !/^[a-f0-9]{40}$/.test(plan.revision || "")
  )
    return ["INVALID_CUTOVER_PLAN"];
  return (plan.scope === 'owner_native' ? ownerReadinessKeys : readinessKeys).filter((k) => plan.readiness?.[k] !== true);
}
export function assertCutoverReady(plan) {
  const blocked = cutoverBlockers(plan);
  if (blocked.length)
    throw Object.assign(Error("CUTOVER_NOT_READY"), { blockers: blocked });
}
export function assertFrozenSnapshot(manifest, now = new Date()) {
  const age = now.getTime() - Date.parse(manifest?.captured_at);
  if (
    manifest?.format !== "memory-loop-legacy-snapshot" ||
    manifest.version !== 1 ||
    manifest.frozen !== true ||
    !Number.isFinite(age) ||
    age < -300000 ||
    age > 15 * 60000 ||
    !sha.test(manifest.database_sha256 || "")
  )
    throw Error("FRESH_FROZEN_SNAPSHOT_REQUIRED");
}
const transitions = {
  prepared: ["ready"],
  ready: ["source_frozen"],
  source_frozen: ["snapshot_verified", "rolled_back"],
  snapshot_verified: ["import_verified", "rolled_back"],
  import_verified: ["activated", "rolled_back"],
  activated: ["verified", "rolled_back"],
  verified: ["rolled_back"],
  rolled_back: [],
};
export function advanceCutover(
  plan,
  next,
  { now = new Date(), snapshot, sourceDigest, writesUnchanged = false } = {},
) {
  assertCutoverReady(plan);
  if (!transitions[plan.phase]?.includes(next))
    throw Error("INVALID_CUTOVER_TRANSITION");
  if (["snapshot_verified", "import_verified", "activated"].includes(next))
    assertFrozenSnapshot(snapshot || plan.snapshot, now);
  if (next === "import_verified" && !sha.test(sourceDigest || ""))
    throw Error("IMPORT_VERIFICATION_REQUIRED");
  if (next === "activated" && !plan.import_digest)
    throw Error("IMPORT_VERIFICATION_REQUIRED");
  if (next === "rolled_back" && ["activated", "verified"].includes(plan.phase))
    assertFrozenSnapshot(plan.snapshot, now);
  if (
    next === "rolled_back" &&
    ["activated", "verified"].includes(plan.phase) &&
    !writesUnchanged
  )
    throw Error("NEW_WRITES_REQUIRE_RECONCILIATION");
  return {
    ...plan,
    phase: next,
    ...(snapshot ? { snapshot } : {}),
    ...(sourceDigest ? { import_digest: sourceDigest } : {}),
    events: [
      ...plan.events,
      { from: plan.phase, to: next, at: now.toISOString() },
    ],
  };
}
export function assertRollbackSafe(baseline, current) {
  if (
    !baseline ||
    !current ||
    !uuid.test(baseline.owner || "") ||
    !sha.test(baseline.collection_digest || "") ||
    !sha.test(baseline.media_digest || "") ||
    !Number.isInteger(baseline.mutation_receipts) ||
    baseline.mutation_receipts < 0 ||
    !Number.isInteger(baseline.review_receipts) ||
    baseline.review_receipts < 0 ||
    current.deletion_requested !== false ||
    baseline.owner !== current.owner ||
    baseline.collection_digest !== current.collection_digest ||
    baseline.media_digest !== current.media_digest ||
    baseline.mutation_receipts !== current.mutation_receipts ||
    baseline.review_receipts !== current.review_receipts ||
    current.deletion_requested
  )
    throw Error("NEW_WRITES_REQUIRE_RECONCILIATION");
  return true;
}
