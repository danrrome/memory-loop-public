export function createVocabularyPipeline(options: {
  createClient: (options: any) => any;
  quality: Record<string, any>;
  lookupOpenEnglishWordNet: (word: string, options?: any) => any[];
  oewnIsAvailable: () => boolean;
  isConfigured: () => boolean;
  model?: string;
}): { enrichVocabularyNote(options: Record<string, unknown>): Promise<Record<string, any>>; [key: string]: any };
