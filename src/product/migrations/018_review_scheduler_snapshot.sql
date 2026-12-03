-- Historical imports keep an empty snapshot; do not invent old algorithm settings.
ALTER TABLE product.review_log ADD COLUMN scheduler_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(scheduler_snapshot)='object');
