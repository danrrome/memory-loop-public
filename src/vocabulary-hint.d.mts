export function answerLeaks(answer: string, hint: string): string[];
export function reverseClueLeaks(answer: string, clue: string): string[];
export function validateVocabularyHint(note: { word: string }, value: string): string;
export function vocabularyHintBatchLine(note: Record<string, unknown>, index: number, model: string): unknown;
