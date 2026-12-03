CREATE TABLE product.starter_installations (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 pack_id TEXT NOT NULL,
 pack_version TEXT NOT NULL,
 sha256 TEXT NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 deck_id BIGINT,
 added_count INTEGER NOT NULL CHECK(added_count>=0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,pack_id,pack_version),
 FOREIGN KEY(user_id,deck_id) REFERENCES product.decks(user_id,id) ON DELETE SET NULL(deck_id)
);
CREATE TABLE product.starter_items (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 pack_id TEXT NOT NULL,
 item_id TEXT NOT NULL,
 first_version TEXT NOT NULL,
 note_id BIGINT,
 PRIMARY KEY(user_id,pack_id,item_id),
 FOREIGN KEY(user_id,note_id) REFERENCES product.notes(user_id,id) ON DELETE SET NULL(note_id)
);
-- Retain tombstones for deliberate deletions: an update must not resurrect them.
ALTER TABLE product.starter_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.starter_installations FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.starter_installations USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
ALTER TABLE product.starter_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.starter_items FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.starter_items USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
