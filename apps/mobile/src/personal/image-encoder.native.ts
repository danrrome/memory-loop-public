import { NativeModules } from "react-native";
import { imageDataUrl } from "./ai-assistant";
import { decodeBytes } from "./decode-bytes";

// Android uses only a temporary bitmap. The original never enters SQLite,
// the public collection or the journal.
export async function encodeLocally(bytes:Uint8Array, mime:string) {
  if(mime==="image/gif") throw Error("PERSONAL_IMAGE_LIMIT");
  const uri=imageDataUrl(bytes,mime);
  const result=await NativeModules.PersonalStorage.fitCardPicture(uri.slice(uri.indexOf(",")+1));
  return decodeBytes(result,133336,"PERSONAL_IMAGE_LIMIT");
}
