ALTER TABLE product.user_settings ADD COLUMN external_ai_allowed BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN ai_consent_version TEXT, ADD COLUMN ai_consent_at TIMESTAMPTZ;
