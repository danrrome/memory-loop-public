export type PortablePresentationAsset = { id: string; kind: "image" | "audio"; mime_type: string; path: string; ai_generated?: boolean };
export function buildPresentationCore(card: { id: string | number; version: number; template_ord: number }, note: { version: number; note_type: string; [field: string]: unknown }, assets?: PortablePresentationAsset[]): unknown;
