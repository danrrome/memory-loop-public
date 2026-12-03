import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { createDeviceSessionStorage } from "../auth/secure-session-storage";
import type { BatchFile, UploadDraft } from "./batch-types";
const store = createDeviceSessionStorage("batch-upload-v1");
const directory = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/.test(owner)) throw Error("INVALID_OWNER");
  return new Directory(Paths.document, "batch-uploads", owner);
};
const closedOwners = new Set<string>(),
  writeQueue = new Map<string, Promise<unknown>>();
function ordered(owner: string, action: () => Promise<unknown>) {
  const next = (writeQueue.get(owner) || Promise.resolve())
    .catch(() => {})
    .then(action);
  writeQueue.set(owner, next);
  return next;
}
export async function loadUpload(owner: string): Promise<UploadDraft | null> {
  closedOwners.delete(owner);
  const text = await store.getItem(owner);
  return text ? JSON.parse(text) : null;
}
export async function saveUpload(owner: string, draft: UploadDraft) {
  if (!closedOwners.has(owner))
    await ordered(owner, () => store.setItem(owner, JSON.stringify(draft)));
}
export async function selectBatchFiles(owner: string): Promise<BatchFile[]> {
  const selected = await getDocumentAsync({
    type: ["image/png", "image/jpeg", "image/webp"],
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (selected.canceled) return [];
  if (selected.assets.length > 100) throw Error("MAX_100_IMAGES");
  const dir = directory(owner);
  dir.create({ intermediates: true, idempotent: true });
  const result: BatchFile[] = [];
  try {
    for (const asset of selected.assets) {
      const from = new File(asset.uri);
      try {
        if (from.size > 8 * 1024 * 1024) throw Error("IMAGE_TOO_LARGE");
        const id = randomUUID(),
          to = new File(dir, id);
        from.copy(to);
        result.push({
          id,
          name: asset.name,
          mime: asset.mimeType || "image/jpeg",
          uri: to.uri,
          uploadKey: randomUUID(),
          registerKey: randomUUID(),
        });
      } finally {
        if (from.uri.startsWith(Paths.cache.uri) && from.exists) from.delete();
      }
    }
    return result;
  } catch (error) {
    for (const f of result) await removeBatchFile(owner, f);
    throw error;
  }
}
export async function readBatchFile(owner: string, item: BatchFile) {
  if (!item.uri?.startsWith(directory(owner).uri.replace(/\/?$/, "/")))
    throw Error("INVALID_FILE");
  const f = new File(item.uri);
  if (f.size > 8 * 1024 * 1024) throw Error("IMAGE_TOO_LARGE");
  return f.bytes();
}
export async function removeBatchFile(owner: string, item: BatchFile) {
  if (item.uri?.startsWith(directory(owner).uri.replace(/\/?$/, "/"))) {
    const f = new File(item.uri);
    if (f.exists) f.delete();
  }
}

const uploading = new Set<string>();
export function claimUpload(owner: string) {
  if (uploading.has(owner)) return null;
  uploading.add(owner);
  return () => {
    uploading.delete(owner);
  };
}

export async function clearUpload(owner: string) {
  closedOwners.add(owner);
  await ordered(owner, async () => {
    const d = directory(owner);
    if (d.exists) d.delete();
    await store.removeItem(owner);
  });
}
