/** Desktop/test fallback. Timings are local diagnostics, never network events. */
export type PersonalTiming = "media_lookup" | "media_read" | "media_prime" | "review_write" | "study_save" | "study_next" | "study_total" | "library_open" | "deck_list";
export function recordPersonalTiming(_operation: PersonalTiming, _milliseconds: number): void {}
