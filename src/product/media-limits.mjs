import { ProductApiError } from "./errors.mjs";
const MiB = 1024 * 1024;
export const mediaLimits = Object.freeze({
  "image/png": 8 * MiB,
  "image/jpeg": 8 * MiB,
  "image/webp": 8 * MiB,
  "image/gif": 8 * MiB,
  "audio/mpeg": 32 * MiB,
  "audio/ogg": 32 * MiB,
  "audio/wav": 32 * MiB,
  "audio/flac": 32 * MiB,
  "application/zip": 64 * MiB,
});
export function mediaMime(bytes) {
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return "image/jpeg";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)))
    return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (bytes.toString("ascii", 0, 4) === "fLaC") return "audio/flac";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WAVE"
  )
    return "audio/wav";
  if (
    bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes[0] === 255 && (bytes[1] & 224) === 224)
  )
    return "audio/mpeg";
  if (bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4])))
    return "application/zip";
  return null;
}
function imageSize(bytes, mime) {
  if (mime === "image/png" && bytes.length >= 24)
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (mime === "image/gif" && bytes.length >= 10)
    return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
  if (mime === "image/webp" && bytes.length >= 30) {
    const kind = bytes.toString("ascii", 12, 16);
    if (kind === "VP8X")
      return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    if (
      kind === "VP8 " &&
      bytes[23] === 157 &&
      bytes[24] === 1 &&
      bytes[25] === 42
    )
      return [bytes.readUInt16LE(26) & 16383, bytes.readUInt16LE(28) & 16383];
    if (kind === "VP8L" && bytes[20] === 47)
      return [
        1 + (((bytes[22] & 63) << 8) | bytes[21]),
        1 + (((bytes[24] & 15) << 10) | (bytes[23] << 2) | (bytes[22] >> 6)),
      ];
  }
  if (mime === "image/jpeg") {
    let at = 2;
    while (at + 4 < bytes.length) {
      if (bytes[at++] !== 255) break;
      while (bytes[at] === 255) at++;
      const marker = bytes[at++];
      if (marker === 217 || marker === 218) break;
      const size = bytes.readUInt16BE(at);
      if (size < 2 || at + size > bytes.length) break;
      if (
        [
          192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207,
        ].includes(marker) &&
        size >= 7
      )
        return [bytes.readUInt16BE(at + 5), bytes.readUInt16BE(at + 3)];
      at += size;
    }
  }
  return null;
}
export function validateMediaBytes(bytes, mime) {
  if (
    !Buffer.isBuffer(bytes) ||
    !Object.hasOwn(mediaLimits, mime) ||
    !bytes.length
  )
    throw new ProductApiError("INVALID_REQUEST");
  if (bytes.length > mediaLimits[mime])
    throw new ProductApiError("PAYLOAD_TOO_LARGE");
  if (mediaMime(bytes) !== mime) throw new ProductApiError("INVALID_REQUEST");
  if (mime.startsWith("image/")) {
    const dimensions = imageSize(bytes, mime);
    if (
      !dimensions ||
      dimensions.some((n) => n < 1 || n > 8192) ||
      dimensions[0] * dimensions[1] > 32000000
    )
      throw new ProductApiError("INVALID_REQUEST");
  }
  return { mime, bytes };
}
