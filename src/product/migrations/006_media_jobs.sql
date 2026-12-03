CREATE TABLE product.media_assets (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  legacy_path TEXT,
  byte_size BIGINT NOT NULL CHECK (byte_size >= 0),
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, id),
  UNIQUE (user_id, legacy_path)
);
CREATE TABLE product.note_media (
  user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
  note_id BIGINT NOT NULL,
  asset_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('audio','image')),
  PRIMARY KEY (user_id, note_id, asset_id, role)
);
CREATE TABLE product.jobs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('import','audio','image','export')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','cancelled')),
  idempotency_key UUID NOT NULL,
  note_id BIGINT,
  deck_id BIGINT,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, id),
  UNIQUE (user_id, idempotency_key)
);
