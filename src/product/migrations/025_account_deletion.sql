CREATE TABLE product.deletion_challenges (
 token_hash TEXT PRIMARY KEY, user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 session_id UUID NOT NULL, expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE product.account_deletions (
 request_id UUID PRIMARY KEY, user_id UUID NOT NULL UNIQUE,
 identity_hash TEXT NOT NULL UNIQUE CHECK(identity_hash ~ '^[a-f0-9]{64}$'),
 requested_at TIMESTAMPTZ NOT NULL DEFAULT now(), retain_until TIMESTAMPTZ NOT NULL,
 collection_deleted_at TIMESTAMPTZ, history_deleted_at TIMESTAMPTZ, jobs_cancelled_at TIMESTAMPTZ,
 files_deleted_at TIMESTAMPTZ, provider_deleted_at TIMESTAMPTZ, completed_at TIMESTAMPTZ,
 attempts INTEGER NOT NULL DEFAULT 0, error_code TEXT
);
ALTER TABLE product.deletion_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.deletion_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.deletion_challenges USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
ALTER TABLE product.account_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.account_deletions FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.account_deletions USING(user_id=product.request_user_id() OR identity_hash=current_setting('memory_loop.identity_hash',true)) WITH CHECK(user_id=product.request_user_id());
CREATE POLICY owner_sessions ON product.sessions USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id() AND auth_issuer=product.request_issuer());
