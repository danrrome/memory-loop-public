import type { Note } from "../notes/types";

// Extra meanings are append-only. Their index is the same persistent slot
// used by typing card ordinal 1000 + index, even after a translation edit.
export function imageField(index?: number) {
  if (index === undefined) return "image";
  if (!Number.isSafeInteger(index) || index < 0) throw Error("INVALID_MEANING");
  return "sense-image:" + index;
}

export function meaningImage(note: Note, index?: number) {
  const field = imageField(index);
  return note.media.find(ref => ref.kind === "image" && ref.field === field);
}
