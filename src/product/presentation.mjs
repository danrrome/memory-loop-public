import { japaneseSides } from "./japanese-presentation.mjs";
import { presentationAssets } from "./presentation-media.mjs";
import { ownCard } from "./cards.mjs";
import { ownNote } from "./notes.mjs";
import { buildPresentationCore } from "./presentation-core.mjs";
export { presentationType, presentationTypes } from "./presentation-core.mjs";
// The DTO builder is shared; authorization and dictionary initialization stay
// in Service. Personal never imports a database pool or a server credential.
export function buildPresentation(card, note, assets = []) {
  return buildPresentationCore(card, note, assets, japaneseSides);
}
export async function getPresentation(client, context, { params }) {
  const card = await ownCard(client, context, params[0]);
  const note = await ownNote(client, context, String(card.note_id));
  return buildPresentation(
    card,
    note,
    await presentationAssets(client, context, note.id),
  );
}
