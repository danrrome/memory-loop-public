export const VOCABULARY_IMAGE_MODEL: string;
export type ImageReview = { depicts_meaning: true; follows_style: true; no_written_answer: true };
export function vocabularyImageRequest(fields: Record<string,string>, style: string): {model:string;n:number;size:string;quality:string;output_format:string;prompt:string};
export function reviewVocabularyImage(client: {responses:{create(body:Record<string,unknown>, options?:{signal?:AbortSignal}):Promise<{status:string;output_text:string;usage?:Record<string,unknown>}>}}, fields:Record<string,string>, style:string, imageDataUrl:string, signal?:AbortSignal, onUsage?:(usage:Record<string,unknown>)=>void):Promise<ImageReview>;
