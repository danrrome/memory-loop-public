ALTER TABLE product.account_deletions ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX account_deletions_pending ON product.account_deletions(next_attempt_at) WHERE completed_at IS NULL;
