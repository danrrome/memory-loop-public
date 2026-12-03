import { createContext, useContext, type PropsWithChildren } from "react";
import { useFonts } from "expo-font";

// Прямые пути включают только используемые файлы, а не весь набор начертаний.
const fontFiles = {
  NotoSansJP_400Regular: require("@expo-google-fonts/noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf"),
  Inter_400Regular: require("@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf"),
  Inter_600SemiBold: require("@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf"),
  Inter_700Bold: require("@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf"),
};

const FontsReady = createContext(false);
export function AppFonts({ children }: PropsWithChildren) {
  // Шрифты включены в пакет. При ошибке системный шрифт сохраняет читаемость.
  const [loaded] = useFonts(fontFiles);
  return <FontsReady.Provider value={loaded}>{children}</FontsReady.Provider>;
}
export function useFontFamily(weight: "400" | "600" | "700") {
  const ready = useContext(FontsReady);
  if (!ready) return undefined;
  return weight === "700"
    ? "Inter_700Bold"
    : weight === "600"
      ? "Inter_600SemiBold"
      : "Inter_400Regular";
}

export function useJapaneseFont() {
  return useContext(FontsReady) ? "NotoSansJP_400Regular" : undefined;
}
