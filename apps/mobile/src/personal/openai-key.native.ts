import * as SecureStore from "expo-secure-store";

// This key never enters SQLite, the selected folder, journals or exports.
// Android's encrypted app storage is removed on uninstall; users reenter it.
const name = "memory-loop-personal-openai-v1";
export async function readPersonalOpenAIKey() { return await SecureStore.getItemAsync(name) || ""; }
export async function hasPersonalOpenAIKey() { return Boolean(await readPersonalOpenAIKey()); }
export async function savePersonalOpenAIKey(input: string) {
  const key = input.trim();
  if (key.length > 512 || !/^sk-[A-Za-z0-9_-]{16,}$/.test(key)) throw Error("PERSONAL_KEY_FORMAT");
  await SecureStore.setItemAsync(name, key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}
export async function removePersonalOpenAIKey() { await SecureStore.deleteItemAsync(name); }
