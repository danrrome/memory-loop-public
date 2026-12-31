// A bounded decoder shared by both media responses. Build the lookup
// table once, then decode each four characters without temporary arrays.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const values = new Uint8Array(128);
for (let i = 0; i < alphabet.length; i++) values[alphabet.charCodeAt(i)] = i;
export function decodeBytes(encoded: string, maximum: number, error: string) {
  if (!encoded || encoded.length > maximum || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    throw Error(error);
  const length = encoded.length / 4 * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  const bytes = new Uint8Array(length);
  for (let i = 0, at = 0; i < encoded.length; i += 4) {
    const n = (values[encoded.charCodeAt(i)] << 18) | (values[encoded.charCodeAt(i + 1)] << 12)
      | (values[encoded.charCodeAt(i + 2)] << 6) | values[encoded.charCodeAt(i + 3)];
    bytes[at++] = n >>> 16;
    if (at < length) bytes[at++] = (n >>> 8) & 255;
    if (at < length) bytes[at++] = n & 255;
  }
  return bytes;
}
