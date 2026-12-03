import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
export const ankiLimit = 64 * 1024 * 1024;
export async function pickAnki() {
  const result = await getDocumentAsync({
    type: "*/*",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const asset = result.assets[0],
    file = new File(asset.uri);
  try {
    if (!/\.apkg$/i.test(asset.name) || file.size > ankiLimit)
      throw Error("INVALID_ARCHIVE");
    const bytes = await file.bytes();
    if (
      !bytes.length ||
      bytes.length > ankiLimit ||
      bytes[0] !== 80 ||
      bytes[1] !== 75
    )
      throw Error("INVALID_ARCHIVE");
    return { name: asset.name, bytes };
  } finally {
    if (file.uri.startsWith(Paths.cache.uri) && file.exists) file.delete();
  }
}
