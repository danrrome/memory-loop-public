-- Separate configurable values belong to each account; defaults retain current scheduling.
ALTER TABLE product.user_settings ADD COLUMN fsrs_parameters jsonb NOT NULL DEFAULT '{"request_retention":0.9,"maximum_interval":36500,"enable_fuzz":true,"enable_short_term":true,"learning_steps":["1m","10m"],"relearning_steps":["10m"]}'::jsonb;
