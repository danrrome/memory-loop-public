import type { CardBlock } from "./types";

// The visible space includes both blocks' padding and the air inside the
// two text lines. On the reference phone it measures about 45 layout units.
// Removing 15 across the two facing edges preserves the outer spacing.
export function cardTextPadding(blocks: CardBlock[], index: number) {
  const role = blocks[index].role;
  if (role === "word" || role === "prompt") {
    return { paddingTop: 8, paddingBottom: blocks[index + 1]?.role === "transcription" ? 0 : 8 };
  }
  if (role === "transcription") {
    const previous = blocks[index - 1]?.role;
    return { paddingTop: previous === "word" || previous === "prompt" ? 1 : 8, paddingBottom: 8 };
  }
  return role === "reading" ? { paddingVertical: 8 } : {};
}
