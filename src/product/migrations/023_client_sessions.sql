-- Browser/extension capabilities are random opaque tokens; only hashes are stored.
-- Provider tokens stay encrypted server-side and are never returned to either client.
CREATE TABLE product.client_sessions (
 id UUID PRIMARY KEY,
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 auth_issuer TEXT NOT NULL,
 auth_subject UUID NOT NULL,
 provider_session_id UUID NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('web','extension')),
 token_hash TEXT NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 vault TEXT,
 provider_expires_at TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL,
 revoked_at TIMESTAMPTZ,
 FOREIGN KEY(auth_issuer,provider_session_id) REFERENCES product.sessions(auth_issuer,provider_session_id) ON DELETE CASCADE
);
ALTER TABLE product.client_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.client_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY client_capability ON product.client_sessions USING(
 user_id=product.request_user_id() OR token_hash=current_setting('memory_loop.client_token_hash',true)
) WITH CHECK(user_id=product.request_user_id() OR token_hash=current_setting('memory_loop.client_token_hash',true));
CREATE INDEX client_sessions_owner_idx ON product.client_sessions(user_id,created_at);
