import { getDocumentAsync } from "expo-document-picker";
import { randomUUID } from "expo-crypto";
import type { BatchFile, UploadDraft } from "./batch-types";
// IndexedDB persists both the small receipt and selected Blob objects. File
// references in a React component alone would disappear on page reload.
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("memory-loop-batch-upload", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("records");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function record<T>(key: string, value?: T): Promise<T | undefined> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
          "records",
          value === undefined ? "readonly" : "readwrite",
        ),
        r =
          value === undefined
            ? tx.objectStore("records").get(key)
            : tx.objectStore("records").put(value, key);
      let result: T | undefined;
      r.onsuccess = () => {
        result = r.result as T;
      };
      tx.oncomplete = () => resolve(value === undefined ? result : value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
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
  return (await record<UploadDraft>("draft:" + owner)) || null;
}
export async function saveUpload(owner: string, draft: UploadDraft) {
  if (!closedOwners.has(owner))
    await ordered(owner, () => record("draft:" + owner, draft));
}
export async function selectBatchFiles(owner: string): Promise<BatchFile[]> {
  const selected = await getDocumentAsync({
    type: ["image/png", "image/jpeg", "image/webp"],
    multiple: true,
    base64: false,
  });
  if (selected.canceled) return [];
  if (selected.assets.length > 100) throw Error("MAX_100_IMAGES");
  const result: BatchFile[] = selected.assets.map((asset) => {
    if (!asset.file || asset.file.size > 8 * 1024 * 1024)
      throw Error("IMAGE_TOO_LARGE");
    return {
      id: randomUUID(),
      name: asset.name,
      mime: asset.file.type,
      uploadKey: randomUUID(),
      registerKey: randomUUID(),
    };
  });
  const db = await database();
  try {
    // One transaction for the selected batch avoids100 database open/close/fsync
    // cycles and either retains every selected Blob or commits none of them.
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite"),
        store = tx.objectStore("records");
      for (const [i, asset] of selected.assets.entries())
        store.put(asset.file, "file:" + owner + ":" + result[i].id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return result;
  } finally {
    db.close();
    for (const asset of selected.assets)
      if (asset.uri.startsWith("blob:")) URL.revokeObjectURL(asset.uri);
  }
}
export async function readBatchFile(owner: string, item: BatchFile) {
  const blob = await record<Blob>("file:" + owner + ":" + item.id);
  if (!blob || blob.size > 8 * 1024 * 1024) throw Error("FILE_UNAVAILABLE");
  return new Uint8Array(await blob.arrayBuffer());
}
export async function removeBatchFile(owner: string, item: BatchFile) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite");
      tx.objectStore("records").delete("file:" + owner + ":" + item.id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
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
  await (writeQueue.get(owner) || Promise.resolve()).catch(() => {});
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite"),
        s = tx.objectStore("records"),
        r = s.openCursor();
      r.onsuccess = () => {
        const c = r.result;
        if (c) {
          if (
            c.key === "draft:" + owner ||
            String(c.key).startsWith("file:" + owner + ":")
          )
            c.delete();
          c.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
