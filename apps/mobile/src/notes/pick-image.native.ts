import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
export async function pickImage() {
  const selected = await getDocumentAsync({type:["image/png","image/jpeg","image/webp"],multiple:false,copyToCacheDirectory:true});
  if (selected.canceled) return null;
  const asset = selected.assets[0], file = new File(asset.uri);
  try {
    // Check size before loading bytes: camera images can exceed mobile memory.
    if (file.size > 8 * 1024 * 1024) throw Error("INVALID_IMAGE");
    const bytes = await file.bytes();
    return {name:asset.name,bytes,mime:asset.mimeType || "image/jpeg"};
  } finally {
    // Delete only the copy owned by our cache, never the user's original.
    if (file.uri.startsWith(Paths.cache.uri) && file.exists) file.delete();
  }
}
