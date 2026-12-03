// Personal credentials are supported only by the native device keystore.
export async function readPersonalOpenAIKey(): Promise<string> { throw Error("PERSONAL_ANDROID_REQUIRED"); }
export async function hasPersonalOpenAIKey(): Promise<boolean> { return false; }
export async function savePersonalOpenAIKey(_key: string): Promise<void> { throw Error("PERSONAL_ANDROID_REQUIRED"); }
export async function removePersonalOpenAIKey(): Promise<void> { throw Error("PERSONAL_ANDROID_REQUIRED"); }
