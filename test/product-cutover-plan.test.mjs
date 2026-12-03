import test from "node:test";
import assert from "node:assert/strict";
import {
  createCutoverPlan,
  cutoverBlockers,
  readinessKeys,
  advanceCutover,
  assertFrozenSnapshot,
  assertRollbackSafe,
} from "../src/product/operations/cutover-plan.mjs";
const now = new Date("2026-10-21T12:00:00Z");
const make = () =>
  createCutoverPlan({
    owner: "11111111-1111-4111-8111-111111111111",
    revision: "a".repeat(40),
    sourceDigest: "b".repeat(64),
    now,
  });
const frozen = {
  format: "memory-loop-legacy-snapshot",
  version: 1,
  frozen: true,
  captured_at: now.toISOString(),
  database_sha256: "c".repeat(64),
};
test("simulation or incomplete external checks cannot authorize a source freeze or activation", () => {
  const p = make();
  assert.equal(cutoverBlockers(p).length, readinessKeys.length);
  assert.throws(() => advanceCutover(p, "ready"), /CUTOVER_NOT_READY/);
  p.readiness = Object.fromEntries(readinessKeys.map((k) => [k, true]));
  let step = advanceCutover(p, "ready", { now });
  assert.throws(
    () => advanceCutover(step, "activated", { now }),
    /INVALID_CUTOVER_TRANSITION/,
  );
  step = advanceCutover(step, "source_frozen", { now });
  assert.throws(
    () =>
      advanceCutover(step, "snapshot_verified", {
        now,
        snapshot: { ...frozen, frozen: false },
      }),
    /FRESH_FROZEN/,
  );
  step = advanceCutover(step, "snapshot_verified", { now, snapshot: frozen });
  step = advanceCutover(step, "import_verified", {
    now,
    sourceDigest: "d".repeat(64),
  });
  step = advanceCutover(step, "activated", { now });
  assert.equal(step.phase, "activated");
  assert.throws(
    () => advanceCutover(step, "rolled_back", { now }),
    /NEW_WRITES_REQUIRE_RECONCILIATION/,
  );
  assert.equal(
    advanceCutover(step, "rolled_back", { now, writesUnchanged: true }).phase,
    "rolled_back",
  );
});
test("old snapshots and changed review receipts refuse fast rollback", () => {
  assert.throws(
    () =>
      assertFrozenSnapshot(
        { ...frozen, captured_at: "2026-10-21T10:00:00Z" },
        now,
      ),
    /FRESH_FROZEN/,
  );
  const baseline = {
    owner: "11111111-1111-4111-8111-111111111111",
    collection_digest: "b".repeat(64),
    media_digest: "c".repeat(64),
    mutation_receipts: 3,
    review_receipts: 5,
    deletion_requested: false,
  };
  assert.ok(assertRollbackSafe(baseline, { ...baseline }));
  for (const change of [
    { review_receipts: 6 },
    { mutation_receipts: 4 },
    { collection_digest: "changed" },
    { media_digest: "changed" },
    { deletion_requested: true },
  ])
    assert.throws(
      () => assertRollbackSafe(baseline, { ...baseline, ...change }),
      /NEW_WRITES_REQUIRE_RECONCILIATION/,
    );
});
