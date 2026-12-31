import { encodeLocally } from "./image-encoder";

export const cardImageLimit=100_000;
export function requireSmallImage(bytes:Uint8Array) {
  if(!bytes.length || bytes.length>cardImageLimit)throw Error("PERSONAL_IMAGE_LIMIT");
}

// Check the WebP container and dimensions before any local write.
export function checkWebP(bytes:Uint8Array) {
  const invalid=()=>{throw Error("PERSONAL_IMAGE_INVALID");};
  if(bytes.length<26)return invalid();
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(v.getUint32(0)!==0x52494646 || v.getUint32(8)!==0x57454250 ||
     v.getUint32(4,true)+8!==bytes.length)return invalid();
  for(let i=12;i+8<=bytes.length;) {
    const size=v.getUint32(i+4,true), kind=v.getUint32(i);
    i+=8;
    if(i+size>bytes.length)return invalid();
    let w=0,h=0;
    if(kind===0x56503820 && size>=10){
      if(bytes[i+3]!==157||bytes[i+4]!==1||bytes[i+5]!==42)return invalid();
      w=v.getUint16(i+6,true)&16383;h=v.getUint16(i+8,true)&16383;
    }else if(kind===0x5650384c && size>=5 && bytes[i]===47){
      const n=v.getUint32(i+1,true);
      w=(n&16383)+1;h=((n>>>14)&16383)+1;
    }else {i+=size+(size%2);continue;}
    if(!w||!h||w>4096||h>4096)return invalid();
    return;
  }
  return invalid();
}

// The limit is in decimal bytes. A provider's compression setting is only
// a preference. The fallback receives the original bytes, never a prompt.
export async function fitImage<T extends string>(bytes:Uint8Array,mime:T,encode=encodeLocally) {
  if(bytes.length<=cardImageLimit) {
    requireSmallImage(bytes);
    return {bytes,mime};
  }
  if(bytes.length>8*1024*1024)throw Error("PERSONAL_IMAGE_LIMIT");
  const result=await encode(bytes,mime);
  requireSmallImage(result);
  checkWebP(result);
  return {bytes:result,mime:"image/webp" as const};
}
