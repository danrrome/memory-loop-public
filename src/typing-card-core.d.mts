export function plainTypingText(value: string): string;
export function normalizeTypedAnswer(value: string): string;
export function buildTypingCard(note: { word: string; sentence?: string; meaning_en?: string; meaning_ru?: string; fields_json?: string }): { answer: string; groups: Array<Array<string | null>>; cellCount: number; promptHtml: string; hintHtml: string; source: string };
export const TYPING_TEMPLATE_ORD: 3;
export const ENGLISH_CARD_ORDS: number[];
