export type StudyLanguage = "en" | "ja";
export const reviewRetentionOptions = [0.85, 0.875, 0.9, 0.925, 0.95] as const;
export function validReviewRetention(value: unknown): value is number {
  return typeof value === "number" && reviewRetentionOptions.some(v => v === value);
}
export function validTimeZone(value: string) {
  if (!value.trim() || value.trim().length > 100) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}
export function deviceTimeZone() {
  try {
    const value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return validTimeZone(value) ? value : "UTC";
  } catch {
    return "UTC";
  }
}
export function toggleLanguage(
  current: StudyLanguage[],
  value: StudyLanguage,
): StudyLanguage[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}
export function validPreferences(languages: StudyLanguage[], zone: string) {
  return (
    languages.length > 0 &&
    languages.length <= 2 &&
    new Set(languages).size === languages.length &&
    languages.every((value) => value === "en" || value === "ja") &&
    validTimeZone(zone)
  );
}
