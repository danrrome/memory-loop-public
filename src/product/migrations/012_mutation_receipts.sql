CREATE TABLE product.mutation_receipts (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 operation TEXT NOT NULL, idempotency_key UUID NOT NULL, body_sha256 TEXT NOT NULL,
 response_status INTEGER NOT NULL, response_body JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,operation,idempotency_key)
);
ALTER TABLE product.mutation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.mutation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.mutation_receipts USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
