export type Bucket = {
  start: string;
  end: string;
  values: Record<string, number>;
};
export function groupDays<T extends { date: string }>(
  rows: T[],
  keys: Array<keyof T & string>,
  maxBars = 24,
): Bucket[] {
  const size = Math.max(1, Math.ceil(rows.length / Math.max(1, maxBars))),
    result: Bucket[] = [];
  for (let start = 0; start < rows.length; start += size) {
    const part = rows.slice(start, start + size),
      values: Record<string, number> = {};
    for (const key of keys)
      values[key] = part.reduce((sum, row) => sum + Number(row[key]), 0);
    result.push({ start: part[0].date, end: part.at(-1)!.date, values });
  }
  return result;
}
export function calendarMonth(month: string) {
  const first = new Date(month + "-01T12:00:00Z"),
    count = new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
    ).getUTCDate(),
    offset = (first.getUTCDay() + 6) % 7;
  return [
    ...Array<string | null>(offset).fill(null),
    ...Array.from(
      { length: count },
      (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
    ),
  ];
}
export function dateLabel(date: string, language: string, full = false) {
  return new Intl.DateTimeFormat(language === "ru" ? "ru-RU" : "en-US", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(full ? { year: "numeric" as const } : {}),
  }).format(new Date(date + "T12:00:00Z"));
}
export const bucketTotal = (bucket: Bucket) =>
  Object.values(bucket.values).reduce((sum, n) => sum + n, 0);
export const compactNumber = (n: number, language: string) =>
  new Intl.NumberFormat(language === "ru" ? "ru-RU" : "en-US", {
    notation: n >= 10000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(n);
