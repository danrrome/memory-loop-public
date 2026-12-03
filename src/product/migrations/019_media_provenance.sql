ALTER TABLE product.media_assets ADD COLUMN provenance jsonb NOT NULL DEFAULT '{"source":"legacy","rights":"unknown_private"}'::jsonb CHECK(jsonb_typeof(provenance)='object');
