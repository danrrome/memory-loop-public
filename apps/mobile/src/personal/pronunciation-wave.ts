// The stored file itself contains the pause. Reopening it in a different
// player must not cut off the first consonant or add a second delay.
export const speechRate = 24000;
export const leadSamples = speechRate / 2;
const maxSamples = 30 * speechRate;

export function pronunciationWave(pcm: Uint8Array): Uint8Array {
  const input = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  if (!pcm.length || pcm.length % 2 || pcm.length / 2 > maxSamples) throw Error("INVALID_SPEECH");
  let first = -1, last = 0, peak = 0, voiced = 0;
  for (let i = 0; i < pcm.length / 2; i++) {
    const level = Math.abs(input.getInt16(2 * i, true));
    if (level < 32) continue;
    if (first < 0) first = i;
    last = i; peak = Math.max(peak, level); voiced++;
  }
  if (first < 0 || voiced < 300 || last - first < speechRate / 12 || peak < 250) throw Error("INVALID_SPEECH");

  // Include quiet sounds around the detected onset. Add a gentle attack
  // and a short tail. All numbers in a PCM WAV header are little endian.
  const count = leadSamples + last - first + 1 + Math.round(speechRate * 0.24);
  const out = new Uint8Array(44 + count * 2);
  const view = new DataView(out.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF"); view.setUint32(4, out.length - 8, true); tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, speechRate, true); view.setUint32(28, speechRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, out.length - 44, true);
  const gain = Math.min(1.5, 27000 / peak);
  for (let i = Math.max(0, first - 480); i <= last; i++) {
    const attack = Math.min(1, Math.max(0, (i - first + 160) / 960));
    const sample = Math.round(input.getInt16(i * 2, true) * gain * attack);
    view.setInt16(44 + 2 * (leadSamples + i - first), sample, true);
  }
  return out;
}

export function assertPronunciation(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44 + 2 * leadSamples || bytes.length > 44 + (maxSamples + speechRate) * 2 ||
      bytes.length % 2 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645 ||
      v.getUint32(4, true) !== bytes.length - 8 || v.getUint16(20, true) !== 1 ||
      v.getUint16(22,true) !== 1 || v.getUint32(24,true) !== speechRate ||
      v.getUint16(34,true) !== 16 || v.getUint32(36) !== 0x64617461 ||
      v.getUint32(40,true) !== bytes.length - 44) throw Error("INVALID_SPEECH");
  let voiced = 0;
  for (let i = 44; i < bytes.length; i += 2) {
    if (Math.abs(v.getInt16(i, true)) < 32) continue;
    if (i < 44 + leadSamples * 2) throw Error("INVALID_SPEECH");
    voiced++;
  }
  if (voiced < 250) throw Error("INVALID_SPEECH");
}
