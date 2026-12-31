export const VOCABULARY_IMAGE_MODEL: string;
export type ImageReview = { depicts_meaning: true; follows_style: true; no_written_answer: true };
export type ImagePlan = {exact_sense:string;reference_kind:'medium'|'public_world'|'user_world';alternatives:string[];selection_reason:string;scene:string;setting:string;avoid:string[];source_urls:string[]};
type ImageClient = {responses:{create(body:Record<string,unknown>, options?:{signal?:AbortSignal}):Promise<{status:string;output_text:string;usage?:Record<string,unknown>;output?:unknown[]}>}};
export function planVocabularyImage(client:ImageClient,fields:Record<string,string>,style:string,signal?:AbortSignal,onUsage?:(usage:Record<string,unknown>)=>void):Promise<ImagePlan>;
export function vocabularyImageRequest(fields: Record<string,string>, style: string, plan:ImagePlan, cardSize?:boolean): {model:string;n:number;size:string;quality:string;output_format:string;prompt:string};
export function reviewVocabularyImage(client:ImageClient, fields:Record<string,string>, style:string, imageDataUrl:string, signal:AbortSignal|undefined, onUsage:((usage:Record<string,unknown>)=>void)|undefined,plan:ImagePlan):Promise<ImageReview>;
