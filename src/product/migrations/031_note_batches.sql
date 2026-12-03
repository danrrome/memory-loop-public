-- Unfinished notes remain visible but never enter scheduling or daily counters.
ALTER TABLE product.notes ADD COLUMN inactive_reason TEXT NOT NULL DEFAULT '' CHECK(length(inactive_reason)<=80);
CREATE TABLE product.note_batches (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 deck_id BIGINT NOT NULL, mode TEXT NOT NULL CHECK(mode IN('none','upload','generate')),
 style TEXT NOT NULL DEFAULT '', expected_images INTEGER NOT NULL CHECK(expected_images BETWEEN 0 AND 100),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id,id),
 FOREIGN KEY(user_id,deck_id) REFERENCES product.decks(user_id,id) ON DELETE CASCADE
);
CREATE TABLE product.note_batch_items (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 batch_id UUID NOT NULL, note_id BIGINT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 99),
 PRIMARY KEY(user_id,batch_id,note_id), UNIQUE(user_id,batch_id,ordinal),
 FOREIGN KEY(user_id,batch_id) REFERENCES product.note_batches(user_id,id) ON DELETE CASCADE,
 FOREIGN KEY(user_id,note_id) REFERENCES product.notes(user_id,id) ON DELETE CASCADE
);
CREATE TABLE product.note_batch_images (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE, batch_id UUID NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 99), asset_id UUID NOT NULL,
 PRIMARY KEY(user_id,batch_id,ordinal),
 FOREIGN KEY(user_id,batch_id) REFERENCES product.note_batches(user_id,id) ON DELETE CASCADE,
 FOREIGN KEY(user_id,asset_id) REFERENCES product.media_assets(user_id,id)
);
DO $$ DECLARE t TEXT; BEGIN FOREACH t IN ARRAY ARRAY['note_batches','note_batch_items','note_batch_images'] LOOP
 EXECUTE format('ALTER TABLE product.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE product.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY owner_rows ON product.%I USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id())',t);
END LOOP; END $$;
CREATE INDEX batch_jobs_idx ON product.jobs(user_id,(payload->>'batch_id'),created_at DESC);
UPDATE product.release_compatibility SET schema_version=31 WHERE singleton;
-- Waiting for prerequisite OCR/text may safely retry before any paid dispatch.
-- Once external_started_at exists the existing recovery rule still forbids retries.
ALTER TABLE product.jobs DROP CONSTRAINT jobs_max_attempts_check;
ALTER TABLE product.jobs ADD CONSTRAINT jobs_max_attempts_check CHECK(max_attempts BETWEEN 1 AND 100);
