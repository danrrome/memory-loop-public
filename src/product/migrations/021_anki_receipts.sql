CREATE TABLE product.anki_import_receipts (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 sha256 TEXT NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 result JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,sha256)
);
ALTER TABLE product.anki_import_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.anki_import_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.anki_import_receipts USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
