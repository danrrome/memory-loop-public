import Constants from "expo-constants";
import { parseRuntimeConfig } from "./runtime";
export function readRuntimeConfig() {
  // Read public endpoints directly on both platforms; exported manifests can contain placeholders.
  return parseRuntimeConfig({
    environment:
      process.env.EXPO_PUBLIC_APP_VARIANT ||
      Constants.expoConfig?.extra?.environment ||
      "development",
    apiBaseUrl: process.env.EXPO_PUBLIC_API_URL || null,
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL || null,
    supabasePublishableKey:
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || null,
  });
}
