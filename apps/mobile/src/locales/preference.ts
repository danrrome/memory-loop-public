import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import {
  setLanguage,
  languageSnapshot,
  subscribeLanguage,
  type Language,
} from "./messages";
const key = "memory-loop-interface-language";
let initialized = false,
  revision = 0;
export async function loadLanguagePreference() {
  if (initialized) return;
  initialized = true;
  const before = revision;
  try {
    const value =
      Platform.OS === "web"
        ? globalThis.localStorage?.getItem(key)
        : await SecureStore.getItemAsync(key);
    if (before === revision && (value === "ru" || value === "en"))
      setLanguage(value);
  } catch {}
}
export function chooseLanguage(value: Language) {
  revision++;
  setLanguage(value);
  try {
    if (Platform.OS === "web") globalThis.localStorage?.setItem(key, value);
    else void SecureStore.setItemAsync(key, value).catch(() => {});
  } catch {}
}
export { languageSnapshot, subscribeLanguage };
