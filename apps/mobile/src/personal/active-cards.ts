// Stored rows are never renumbered. The two original active IDs (1 and 3)
// keep all their events. Additional meanings have their own card IDs.
export const recognitionOrd = 1;
export const typingOrd = 3;
export const firstSenseOrd = 1000;
export const isTyping = (ord:number) => ord === typingOrd || ord >= firstSenseOrd;

// Queries use n for the owning note and c for the card. Apply this before
// sorting, pagination and quotas so a hidden template cannot use a slot.
export const activeCard = "n.note_type='english_context' AND (c.ord IN (1,3) OR c.ord>=1000)";
export const activeEvent = "EXISTS (SELECT 1 FROM cards live WHERE live.id=e.card_id AND (live.ord IN (1,3) OR live.ord>=1000))";
export const activeDeck = "lower(d.path)<>'japanese' AND lower(d.path) NOT LIKE 'japanese::%' AND " +
  "(NOT EXISTS(SELECT 1 FROM notes dn WHERE dn.deck_id=d.id) OR EXISTS(SELECT 1 FROM notes dn WHERE dn.deck_id=d.id AND dn.note_type='english_context'))";

export function reservedPath(path:string) {
  return /^japanese(?:::|$)/i.test(path.trim());
}

// Hint counts are a cap on letters, not UTF-16 positions. Spaces, apostrophes
// and hyphens are separators and never count as prompted letters.
export function hintCount(answer:string) {
  const length = Array.from(answer.normalize("NFC")).filter(c=>/\p{L}/u.test(c)).length;
  return length <= 3 ? 0 : length <= 6 ? 1 : length <= 9 ? 2 : 3;
}
