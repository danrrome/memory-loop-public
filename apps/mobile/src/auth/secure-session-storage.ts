import { Platform } from "react-native";
import { createVolatileStorage } from "./volatile-storage";
import * as SecureStore from "expo-secure-store";
import {
  createChunkedSessionStorage,
  type SecureKeyValueStore,
} from "./chunked-storage";

export function createDeviceSessionStorage(storageKey: string) {
  if (Platform.OS === "web") return createVolatileStorage();
  const store: SecureKeyValueStore = {
    getItemAsync: (key) => SecureStore.getItemAsync(key),
    setItemAsync: (key, value, options) =>
      SecureStore.setItemAsync(
        key,
        value,
        options as SecureStore.SecureStoreOptions,
      ),
    deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
  };
  return createChunkedSessionStorage(store, {
    prefix: `ml-${storageKey}`,
    chunkBytes: 1400,
    maxBytes: 89_600,
    writeOptions: {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    },
  });
}
