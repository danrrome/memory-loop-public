import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
const directory = () => new Directory(Paths.cache, "memory-loop-playback");
export async function clearMediaResources() {
  const exports = new Directory(Paths.cache, "memory-loop-exports");
  if (exports.exists) exports.delete();
  const dir = directory();
  if (dir.exists) dir.delete();
  // Remove only files produced by older Memory Loop versions, never other caches.
  for (const item of Paths.cache.list())
    if (
      item instanceof File &&
      /^memory-loop-[0-9a-f-]{36}\.(png|jpeg|webp|gif|mp3|ogg|wav|flac)$/.test(
        item.name,
      )
    )
      item.delete();
}
export async function createMediaResource(bytes: Uint8Array, mime: string) {
  const extension = mime.split("/")[1] === "mpeg" ? "mp3" : mime.split("/")[1];
  if (!/^(png|jpeg|webp|gif|mp3|ogg|wav|flac)$/.test(extension))
    throw Error("Unsupported media");
  const dir = directory();
  dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, randomUUID() + "." + extension);
  try {
    file.create();
    file.write(bytes);
  } catch (error) {
    try {
      if (file.exists) file.delete();
    } catch {}
    throw error;
  }
  return {
    uri: file.uri,
    dispose: () => {
      try {
        if (file.exists) file.delete();
      } catch {}
    },
  };
}
