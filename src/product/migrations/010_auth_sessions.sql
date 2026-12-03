-- Provider passwords and access/refresh tokens are never stored here.
ALTER TABLE product.profiles
  ALTER COLUMN display_name SET DEFAULT 'Ученик',
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0);

UPDATE product.profiles SET display_name = 'Ученик' WHERE btrim(display_name) = '';

ALTER TABLE product.user_settings
  ADD COLUMN study_languages TEXT[] NOT NULL DEFAULT ARRAY['en']::TEXT[]
    CHECK (cardinality(study_languages) BETWEEN 1 AND 2
      AND study_languages <@ ARRAY['en','ja']::TEXT[]);

CREATE TABLE product.sessions (
  auth_issuer TEXT NOT NULL,
  provider_session_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (auth_issuer, provider_session_id),
  CHECK (expires_at > created_at)
);

CREATE INDEX sessions_user_active_idx
  ON product.sessions (user_id, expires_at)
  WHERE revoked_at IS NULL;
