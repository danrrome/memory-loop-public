CREATE TABLE product.legacy_imports (
  user_id UUID PRIMARY KEY REFERENCES product.users(id) ON DELETE CASCADE,
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  source_digest TEXT NOT NULL CHECK (source_digest ~ '^[a-f0-9]{64}$'),
  media_digest TEXT NOT NULL CHECK (media_digest ~ '^[a-f0-9]{64}$'),
  counts JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
