import { copyStarterMedia } from "./media.mjs";
import {
  allowedPack,
  validatePack,
  packDigest,
  listStarterPacks,
} from "./catalog.mjs";
import { objectOnly } from "../http.mjs";
import { ProductApiError } from "../errors.mjs";
import { createDeck, lockDeckTree } from "../decks.mjs";
import { createNote } from "../notes.mjs";
export async function starterCatalog(c, u) {
  const { rows } = await c.query(
    "SELECT pack_id,pack_version,deck_id::text FROM product.starter_installations WHERE user_id=$1",
    [u.userId],
  );
  return { ...listStarterPacks(), installed: rows };
}
export async function installStarterPack(c, u, x) {
  objectOnly(x.body, ["version", "sha256"], ["version", "sha256"]);
  const pack = allowedPack(x.params[0], x.body.version);
  if (x.body.sha256 !== packDigest(pack))
    throw new ProductApiError("STALE_VERSION");
  return installPack(c, u, pack, x);
}
// Caller supplies a reviewed bundled pack, never request-authored contents.
// One transaction owns deck creation, notes, fresh cards and receipts.
export async function installPack(
  c,
  u,
  pack,
  { now, mediaRoot, effects = [] },
) {
  validatePack(pack);
  await lockDeckTree(c, u);
  const digest = packDigest(pack);
  const previous = (
    await c.query(
      "SELECT * FROM product.starter_installations WHERE user_id=$1 AND pack_id=$2 AND pack_version=$3",
      [u.userId, pack.id, pack.version],
    )
  ).rows[0];
  if (previous) {
    if (previous.sha256 !== digest) throw new ProductApiError("CONFLICT");
    return {
      pack_id: pack.id,
      version: pack.version,
      deck_id: previous.deck_id === null ? null : String(previous.deck_id),
      added: 0,
      preserved: pack.items.length,
      already_installed: true,
    };
  }
  let deckId = (
    await c.query(
      "SELECT deck_id::text FROM product.starter_installations WHERE user_id=$1 AND pack_id=$2 AND deck_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",
      [u.userId, pack.id],
    )
  ).rows[0]?.deck_id;
  let added = 0;
  const seen = new Set(
    (
      await c.query(
        "SELECT item_id FROM product.starter_items WHERE user_id=$1 AND pack_id=$2",
        [u.userId, pack.id],
      )
    ).rows.map((r) => r.item_id),
  );
  const missing = pack.items.filter((item) => !seen.has(item.id));
  if (missing.length && !deckId) {
    const language =
      (
        await c.query(
          "SELECT interface_language FROM product.user_settings WHERE user_id=$1",
          [u.userId],
        )
      ).rows[0]?.interface_language || "ru";
    const base = pack.title[language];
    let path = base,
      i = 1;
    while (
      (
        await c.query(
          "SELECT 1 FROM product.decks WHERE user_id=$1 AND lower(path)=lower($2)",
          [u.userId, path],
        )
      ).rowCount
    )
      path = `${base} (${++i})`;
    deckId = (await createDeck(c, u, { body: { path, daily_new_limit: 10 } }))
      .id;
  }
  for (const item of missing) {
    const copied = await copyStarterMedia(c, u, pack, item, {
      mediaRoot,
      effects,
    });
    const note = await createNote(c, u, {
      body: {
        deck_id: deckId,
        note_type: "english_context",
        media: copied.media,
        fields: {
          ...item.fields,
          ...copied.fields,
          source: `Memory Loop · ${pack.id} · ${pack.version} · ${item.id}`,
        },
      },
      now,
    });
    await c.query(
      "INSERT INTO product.starter_items(user_id,pack_id,item_id,first_version,note_id) VALUES($1,$2,$3,$4,$5)",
      [u.userId, pack.id, item.id, pack.version, note.id],
    );
    added++;
  }
  await c.query(
    "INSERT INTO product.starter_installations(user_id,pack_id,pack_version,sha256,deck_id,added_count) VALUES($1,$2,$3,$4,$5,$6)",
    [u.userId, pack.id, pack.version, digest, deckId || null, added],
  );
  return {
    pack_id: pack.id,
    version: pack.version,
    deck_id: deckId || null,
    added,
    preserved: pack.items.length - added,
    already_installed: false,
  };
}
