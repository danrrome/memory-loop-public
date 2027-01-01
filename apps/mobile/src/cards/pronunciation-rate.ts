// Playback only. Never resample the saved file or compound a previous rate.
// Recorded example sentences and the hosted edition keep their original tempo.
export function pronunciationRate(personal: boolean, label?: "word" | "sentence") {
  return personal && label !== "sentence" ? 0.7 : 1;
}
