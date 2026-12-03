-- Аккаунт продукта не хранит пароль провайдера авторизации.
CREATE TABLE product.users (
  id UUID PRIMARY KEY,
  auth_issuer TEXT,
  auth_subject TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleting','deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((auth_issuer IS NULL) = (auth_subject IS NULL)),
  UNIQUE (auth_issuer, auth_subject)
);
CREATE TABLE product.profiles (
  user_id UUID PRIMARY KEY REFERENCES product.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE product.user_settings (
  user_id UUID PRIMARY KEY REFERENCES product.users(id) ON DELETE CASCADE,
  interface_language TEXT NOT NULL DEFAULT 'ru',
  translation_language TEXT NOT NULL DEFAULT 'ru',
  study_timezone TEXT NOT NULL DEFAULT 'Europe/London',
  day_start_hour SMALLINT NOT NULL DEFAULT 0 CHECK (day_start_hour BETWEEN 0 AND 23),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
