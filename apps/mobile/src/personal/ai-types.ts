import type { Draft } from "../notes/draft";
export type PersonalSuggestion = {
  id: string;
  deck_id: string;
  asset_id: string | null;
  fields: Draft;
  canonical: Record<string, any>;
};
