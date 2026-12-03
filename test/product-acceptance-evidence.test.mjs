import test from "node:test";
import assert from "node:assert/strict";
import {
  acceptanceCases,
  evaluateAcceptance,
} from "./helpers/acceptance-cases.mjs";
const candidate = {
  revision: "a".repeat(40),
  api_revision: "b".repeat(40),
  artifacts: { android: "c".repeat(64), ios: "d".repeat(64) },
};
function fixture() {
  return {
    format: 1,
    revision: candidate.revision,
    api_revision: candidate.api_revision,
    findings: [],
    checks: ["android", "ios"].flatMap((platform) =>
      acceptanceCases.map((id) => ({
        case: id,
        platform,
        status: "passed",
        device_kind: "physical",
        auth: "live",
        artifact_sha256: candidate.artifacts[platform],
        device_model: "Synthetic schema fixture",
        os_version: "test",
        observed_at: "2026-10-21T12:00:00Z",
        evidence_reference: "synthetic-fixture-only",
      })),
    ),
  };
}
test("automated, emulator or one-platform results cannot claim two-platform acceptance", () => {
  assert.equal(evaluateAcceptance(fixture(), candidate).ready, true);
  for (const patch of [
    { device_kind: "browser" },
    { device_kind: "emulator" },
    { auth: "synthetic" },
    { status: "blocked" },
    { artifact_sha256: "e".repeat(64) },
    { evidence_reference: "" },
  ]) {
    const r = fixture();
    Object.assign(r.checks[0], patch);
    assert.equal(evaluateAcceptance(r, candidate).ready, false);
  }
  const r = fixture();
  r.checks = r.checks.filter((c) => c.platform !== "ios");
  assert.equal(evaluateAcceptance(r, candidate).ready, false);
});
test("new revision, duplicate evidence and fixes without retesting leave acceptance open", () => {
  const r = fixture();
  r.findings.push({
    id: "recovery-hang",
    severity: "critical",
    status: "fixed",
  });
  assert.equal(evaluateAcceptance(r, candidate).ready, false);
  r.findings[0].status = "verified";
  assert.equal(evaluateAcceptance(r, candidate).ready, true);
  r.checks.push(r.checks[0]);
  assert.equal(evaluateAcceptance(r, candidate).ready, false);
  assert.equal(
    evaluateAcceptance(fixture(), { ...candidate, revision: "f".repeat(40) })
      .ready,
    false,
  );
});
