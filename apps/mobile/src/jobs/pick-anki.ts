import { getDocumentAsync } from "expo-document-picker";
export const ankiLimit = 64 * 1024 * 1024;
export async function pickAnki() {
  const result = await getDocumentAsync({
    type: "*/*",
    multiple: false,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (
    !/\.apkg$/i.test(asset.name) ||
    !asset.file ||
    asset.file.size > ankiLimit
  )
    throw Error("INVALID_ARCHIVE");
  const bytes = new Uint8Array(await asset.file.arrayBuffer());
  if (
    !bytes.length ||
    bytes.length > ankiLimit ||
    bytes[0] !== 80 ||
    bytes[1] !== 75
  )
    throw Error("INVALID_ARCHIVE");
  return { name: asset.name, bytes };
}
