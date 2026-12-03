import type { PersonalClient } from "./client";
// The first Personal release is an Android application. A browser must not
// silently substitute volatile memory for the promised persistent collection.
export function personalClient(): PersonalClient { throw Error("PERSONAL_ANDROID_REQUIRED"); }
