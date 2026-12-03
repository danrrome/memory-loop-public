import Constants from "expo-constants";

// The edition is fixed when building the application. A screen or imported
// note cannot change the source of the user's collection at runtime.
export const isPersonal = Constants.expoConfig?.extra?.edition === "personal";
