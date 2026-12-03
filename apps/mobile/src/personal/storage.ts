import type { SqlDriver } from "../cache/store";
import type { LocalMedia } from "./collection";
export type StorageProgress = (stage: "opening" | "media", done?: number, total?: number) => void;
// Personal persistence requires Android's local folder grant. A browser must
// never substitute volatile storage for the selected recoverable collection.
export async function preparePersonalStorage(_progress?: StorageProgress): Promise<boolean> { throw Error("PERSONAL_ANDROID_REQUIRED"); }
export async function choosePersonalStorage(_progress?: StorageProgress): Promise<boolean> { throw Error("PERSONAL_ANDROID_REQUIRED"); }
export function preparedPersonalStorage(): { driver: SqlDriver; media: LocalMedia; folder: string } { throw Error("PERSONAL_ANDROID_REQUIRED"); }
export function personalFolderLabel(): string { return ""; }
