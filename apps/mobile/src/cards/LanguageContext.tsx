import { createContext } from "react";
export const CardLanguage = createContext<"en" | "ja">("en");

// Scoped to the current card renderer; does not expose a Japanese answer on its front.
export const ShowRomaji = createContext(true);
