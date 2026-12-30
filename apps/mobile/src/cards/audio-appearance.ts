import { colors } from "../ui/theme";

// A fixed size leaves room on either side even on narrow study cards.
export const audioButtonSize = { width: 104, height: 48 } as const;

// Switch the entire symbol and its background together. The player supplies
// the playback state so a cancelled start cannot leave the button lit.
const idle = { backgroundColor: "#242741", borderColor: "#495477", ink: colors.accent };
const active = { backgroundColor: "#69e4bd", borderColor: "#97f4d0", ink: "#082f2a" };

export function audioAppearance(playing: boolean) {
  return playing ? active : idle;
}
