import { randomUUID } from "node:crypto";
import { createProductPool } from "../../src/product/database.mjs";
import {
  createProductRuntimePool,
  configureProductRuntimeRole,
} from "../../src/product/runtime-role.mjs";
import { migrateProductDatabase } from "../../src/product/migrations.mjs";
import { establishProductSession } from "../../src/product/auth/accounts.mjs";
import { createVerifiedUserContext } from "../../src/product/user-context.mjs";

export const isolationConfigured = Boolean(
  process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
);
export async function isolationFixture() {
  const admin = createProductPool({
    ...process.env,
    PRODUCT_DATABASE_URL: process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
  });
  await migrateProductDatabase(admin);
  await configureProductRuntimeRole(admin, process.env.PRODUCT_API_TEST_ROLE);
  const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
  url.username = process.env.PRODUCT_API_TEST_ROLE;
  const api = createProductRuntimePool({
    ...process.env,
    PRODUCT_RUNTIME_DATABASE_URL: url.toString(),
  });
  const issuer = `https://${randomUUID()}.supabase.co/auth/v1`;
  const make = async () => {
    const identity = {
      issuer,
      subject: randomUUID(),
      sessionId: randomUUID(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      emailConfirmedAt: new Date().toISOString(),
    };
    const profile = await establishProductSession(api, identity);
    return {
      identity,
      context: createVerifiedUserContext({ userId: profile.id, ...identity }),
      profile,
    };
  };
  try {
    return {
      admin,
      api,
      issuer,
      a: await make(),
      b: await make(),
      async close() {
        await admin.query("DELETE FROM product.users WHERE auth_issuer=$1", [
          issuer,
        ]);
        await api.end();
        await admin.end();
      },
    };
  } catch (error) {
    await api.end();
    await admin.end();
    throw error;
  }
}
export async function seedCollection(f, who, word = "example") {
  const {
    rows: [deck],
  } = await f.admin.query(
    "INSERT INTO product.decks(user_id,name,path) VALUES($1,$2,$2) RETURNING id::text,version",
    [who.context.userId, `Deck-${randomUUID()}`],
  );
  for (const ord of [0, 1, 2])
    await f.admin.query(
      "INSERT INTO product.templates(user_id,ord,name,front,back,css) VALUES($1,$2,'Context','{{Word}}','{{Sentence}}','') ON CONFLICT DO NOTHING",
      [who.context.userId, ord],
    );
  const {
    rows: [note],
  } = await f.admin.query(
    "INSERT INTO product.notes(user_id,deck_id,word,sentence,meaning_ru) VALUES($1,$2,$3,$4,'пример') RETURNING *",
    [who.context.userId, deck.id, word, `Sentence ${word}`],
  );
  const { rows: cards } = await f.admin.query(
    "INSERT INTO product.cards(user_id,note_id,template_ord,due) SELECT $1,$2,n,now()-interval '1 day' FROM generate_series(0,2)n RETURNING *",
    [who.context.userId, note.id],
  );
  return { deck, note, cards };
}
