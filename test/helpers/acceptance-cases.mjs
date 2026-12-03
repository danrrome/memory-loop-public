// Physical-device evidence is separate from automated checks. This validates
// completeness/consistency of an operator report, not the truth of a manual claim.
export const acceptanceCases = [
  "clean_install",
  "first_launch",
  "sign_in",
  "password_recovery",
  "english_lesson",
  "japanese_kana_lesson",
  "profile_editor",
  "cross_client",
  "interrupted_review",
  "owner_isolation",
  "large_collection",
  "accessibility_audio",
  "export",
  "account_deletion",
];
const sha = /^[a-f0-9]{64}$/;
const revision = /^[a-f0-9]{40}$/;
export function evaluateAcceptance(report, candidate) {
  const blockers = [];
  if (
    !report ||
    report.format !== 1 ||
    !Array.isArray(report.checks) ||
    !Array.isArray(report.findings) ||
    !revision.test(candidate?.revision || "") ||
    !revision.test(candidate?.api_revision || "")
  )
    return { ready: false, blockers: ["INVALID_REPORT"] };
  if (
    report.revision !== candidate.revision ||
    report.api_revision !== candidate.api_revision
  )
    blockers.push("REVISION_MISMATCH");
  for (const platform of ["android", "ios"]) {
    const artifact = candidate.artifacts?.[platform];
    if (!sha.test(artifact || ""))
      blockers.push(platform + ":ARTIFACT_REQUIRED");
    for (const id of acceptanceCases) {
      const entries = report.checks.filter(
        (c) => c?.platform === platform && c.case === id,
      );
      if (entries.length !== 1) {
        blockers.push(platform + ":" + id + ":ONE_RESULT_REQUIRED");
        continue;
      }
      const c = entries[0];
      if (
        c.status !== "passed" ||
        c.device_kind !== "physical" ||
        c.auth !== "live" ||
        !artifact ||
        c.artifact_sha256 !== artifact ||
        !c.device_model?.trim() ||
        !c.os_version?.trim() ||
        !c.evidence_reference?.trim() ||
        !Number.isFinite(Date.parse(c.observed_at)) ||
        Date.parse(c.observed_at) > Date.now() + 300000
      )
        blockers.push(platform + ":" + id + ":PHYSICAL_LIVE_EVIDENCE_REQUIRED");
    }
  }
  for (const finding of report.findings) {
    if (
      !finding?.id ||
      !["critical", "major", "minor"].includes(finding.severity) ||
      !["open", "fixed", "verified"].includes(finding.status)
    )
      blockers.push("INVALID_FINDING");
    else if (
      ["critical", "major"].includes(finding.severity) &&
      finding.status !== "verified"
    )
      blockers.push("UNVERIFIED_FINDING:" + finding.id);
  }
  return { ready: blockers.length === 0, blockers };
}
