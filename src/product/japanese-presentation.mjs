import { initializeJapaneseStudy, japaneseStudyFields } from "../japanese-study.mjs";
import { japaneseSides as portableSides } from "./japanese-presentation-core.mjs";
export { furiganaContent } from "./japanese-presentation-core.mjs";
// Service computes particle-aware annotations once per note presentation.
// Personal stores these same annotations in the portable library at transfer.
await initializeJapaneseStudy();
export function japaneseSides(type, note, assets = []) {
  let fields = {}; try { fields = JSON.parse(note.fields_json || "{}"); } catch {}
  return portableSides(type, note, assets, japaneseStudyFields(fields));
}
