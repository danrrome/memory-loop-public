CREATE TABLE product.review_receipts (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 review_id UUID NOT NULL, card_id BIGINT NOT NULL, body_sha256 TEXT NOT NULL,
 response_body JSONB NOT NULL, accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,review_id)
);
ALTER TABLE product.review_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.review_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.review_receipts USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
