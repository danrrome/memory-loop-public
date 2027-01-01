type ReadingInput = { word:string; transcription:string; grammar?:{part_of_speech?: string}; part_of_speech?:string; sentence?:string; meaning_en?:string; meaning_ru?:string };
export const readingInstruction: string;
export function pronunciationIssue(note: ReadingInput): string;
export function expectedReading(note: ReadingInput): {sound:string;part?:boolean;stressOnly?:boolean} | null;
