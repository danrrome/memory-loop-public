import { getDocumentAsync } from "expo-document-picker";
export async function pickImage() {
  const selected = await getDocumentAsync({type:["image/png","image/jpeg","image/webp"],multiple:false,copyToCacheDirectory:true,base64:false});
  if (selected.canceled) return null;
  const asset = selected.assets[0];
  if (!asset.file || asset.file.size > 8 * 1024 * 1024) throw Error("INVALID_IMAGE");
  return {name:asset.name,bytes:new Uint8Array(await asset.file.arrayBuffer()),mime:asset.file.type};
}
