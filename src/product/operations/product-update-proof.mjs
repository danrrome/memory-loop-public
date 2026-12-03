import { cutoverBlockers } from "./cutover-plan.mjs";

// A completed migration is historical evidence. Updating its already active
// PostgreSQL product must not reopen SQLite or compare later study rows with
// the frozen import. Initial cutovers retain all of their original gates.
export function assertCompletedProductUpdate(plan, activation, current, writeMode) {
  if (cutoverBlockers(plan).length || plan.phase !== "verified" ||
      !/^[a-f0-9]{64}$/.test(plan.import_digest || "") ||
      !/^[a-f0-9]{64}$/.test(plan.snapshot?.database_sha256 || "") ||
      !plan.events.some(e => e.from === "activated" && e.to === "verified" && Number.isFinite(Date.parse(e.at))) ||
      activation?.environment !== "production" || activation.write_mode !== writeMode ||
      !/^releases\/[a-f0-9]{40}$/.test(current || "") || activation.next !== current ||
      !Number.isFinite(Date.parse(activation.at)) || Date.parse(activation.at) > Date.now() + 300000)
    throw Error("COMPLETED_PRODUCT_UPDATE_NOT_VERIFIED");
  return true;
}
export function assertOriginalImportReceipt(plan, receipt) {
  if (receipt?.source_digest !== plan.import_digest || receipt?.source_sha256 !== plan.snapshot.database_sha256)
    throw Error("ORIGINAL_IMPORT_RECEIPT_MISMATCH");
  return true;
}
