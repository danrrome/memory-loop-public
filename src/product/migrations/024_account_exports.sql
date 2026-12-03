CREATE TABLE product.account_exports (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 job_id UUID NOT NULL, byte_size BIGINT NOT NULL CHECK(byte_size>0), sha256 TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL,
 UNIQUE(user_id,id), FOREIGN KEY(user_id,job_id) REFERENCES product.jobs(user_id,id) ON DELETE CASCADE
);
ALTER TABLE product.account_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.account_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.account_exports USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
