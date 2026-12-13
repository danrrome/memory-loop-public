export const DEFAULT_STUDY_TIME_ZONE = process.env.SRS_TIME_ZONE || "Europe/London";

export function configuredStudyTimeZone() {
  return DEFAULT_STUDY_TIME_ZONE;
}

// Сдвигаем календарную дату, а не timestamp на days * 24 часа:
// при переводе часов сутки могут длиться 23 или 25 часов.
export function studyDayAfter(date, days, timeZone = DEFAULT_STUDY_TIME_ZONE) {
  if (!Number.isInteger(days) || days < 0) throw new RangeError("Нужен целый неотрицательный интервал дней.");
  const local = zonedParts(date, timeZone);
  const target = new Date(Date.UTC(local.year, local.month - 1, local.day + days));
  return localMidnightUtc(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate(), timeZone);
}

export function studyDaysBetween(earlier, later, timeZone = DEFAULT_STUDY_TIME_ZONE) {
  const calendarNumber = (date) => {
    const local = zonedParts(date, timeZone);
    return Date.UTC(local.year, local.month - 1, local.day) / 86400000;
  };
  return calendarNumber(later) - calendarNumber(earlier);
}

export function studyDayBounds(date = new Date(), timeZone = DEFAULT_STUDY_TIME_ZONE) {
  const localDate = zonedParts(date, timeZone);
  const nextCalendarDate = new Date(Date.UTC(localDate.year, localDate.month - 1, localDate.day + 1));
  const start = localMidnightUtc(localDate.year, localDate.month, localDate.day, timeZone);
  const end = localMidnightUtc(
    nextCalendarDate.getUTCFullYear(),
    nextCalendarDate.getUTCMonth() + 1,
    nextCalendarDate.getUTCDate(),
    timeZone,
  );
  return { start, end, timeZone };
}

function localMidnightUtc(year, month, day, timeZone) {
  const desiredAsUtc = Date.UTC(year, month - 1, day);
  let candidate = desiredAsUtc - offsetAt(new Date(desiredAsUtc), timeZone);
  candidate = desiredAsUtc - offsetAt(new Date(candidate), timeZone);
  return new Date(candidate);
}

function offsetAt(date, timeZone) {
  const parts = zonedParts(date, timeZone, true);
  const representedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return representedAsUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function zonedParts(date, timeZone, includeTime = false) {
  const timestamp = new Date(date);
  if (!Number.isFinite(timestamp.getTime())) throw new RangeError("Некорректное время учебного дня.");
  const options = {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
  };
  if (includeTime) {
    options.hour = "2-digit";
    options.minute = "2-digit";
    options.second = "2-digit";
  }
  const values = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", options)
      .formatToParts(timestamp)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}
