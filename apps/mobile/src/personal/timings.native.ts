import { NativeModules } from "react-native";
import type { PersonalTiming } from "./timings";
export type { PersonalTiming } from "./timings";

/** Fixed labels and elapsed time only. Diagnostics must not affect a saved
 * answer, require a server connection, or include any card/credential data. */
export function recordPersonalTiming(operation: PersonalTiming, milliseconds: number): void {
  try {
    if (Number.isFinite(milliseconds) && milliseconds >= 0)
      NativeModules.PersonalStorage?.recordTiming?.(operation, milliseconds);
  } catch { /* The optional observer is never part of the write contract. */ }
}
