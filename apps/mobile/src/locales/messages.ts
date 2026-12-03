import ru from "./ru.json";
import en from "./en.json";
export type Language = "ru" | "en";
export type MessageKey = keyof typeof ru;
export const resources: Record<Language, Record<MessageKey, string>> = {
  ru,
  en,
};
let activeLanguage: Language = "ru";
const listeners = new Set<() => void>();
export const languageSnapshot = () => activeLanguage;
export const subscribeLanguage = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function setLanguage(language: Language) {
  if (language !== activeLanguage) {
    activeLanguage = language;
    for (const listener of listeners) listener();
  }
}
export const localeFor = (language: Language) =>
  language === "ru" ? "ru-RU" : "en-US";
export function formatNumber(
  value: number,
  language: Language,
  options: Intl.NumberFormatOptions = {},
) {
  return new Intl.NumberFormat(localeFor(language), options).format(value);
}
export function formatDateTime(
  value: string | number | Date,
  language: Language,
  timeZone?: string,
) {
  return new Intl.DateTimeFormat(localeFor(language), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(value));
}
export function messages(language: Language) {
  return Object.assign(
    (key: MessageKey, values: Record<string, string | number> = {}) =>
      resources[language][key].replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) => {
        if (!Object.hasOwn(values, name))
          throw new Error("MISSING_TRANSLATION_VALUE");
        return String(values[name]);
      }),
    {
      language,
      number: (value: number, options?: Intl.NumberFormatOptions) =>
        formatNumber(value, language, options),
      dateTime: (value: string | number | Date, timeZone?: string) =>
        formatDateTime(value, language, timeZone),
    },
  );
}
export function text(
  key: MessageKey,
  values?: Record<string, string | number>,
) {
  return messages(activeLanguage)(key, values);
}
