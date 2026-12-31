// Non-native builds cannot store an oversized original in place of a
// compressed picture. Android resolves the sibling .native.ts module.
export async function encodeLocally(_bytes:Uint8Array,_mime:string):Promise<Uint8Array> {
  throw Error("PERSONAL_IMAGE_LIMIT");
}
