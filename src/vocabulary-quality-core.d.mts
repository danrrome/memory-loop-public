export function createVocabularyQuality(options: {
  createClient: (options: any) => any;
  sha256: (text: string) => string;
  reviewModel: () => string;
}): Record<string, any>;
