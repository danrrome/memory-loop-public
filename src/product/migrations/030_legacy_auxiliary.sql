ALTER TABLE product.user_settings ADD COLUMN again_delay_minutes INTEGER NOT NULL DEFAULT 1
  CHECK (again_delay_minutes BETWEEN 1 AND 1440);

-- Preserve original history separately from executable product jobs/receipts.
-- A legacy receipt must never be accepted as a receipt for a new API request.
CREATE TABLE product.legacy_auxiliary (
  user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
  source_table TEXT NOT NULL CHECK (source_table IN (
    'app_settings','typing_review_receipts','inactive_notes','note_batches',
    'note_batch_images','note_batch_items','note_batch_operations',
    'note_image_styles','note_jobs','note_queue_control')),
  records JSONB NOT NULL CHECK (jsonb_typeof(records)='array'),
  PRIMARY KEY (user_id,source_table)
);
ALTER TABLE product.legacy_auxiliary ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.legacy_auxiliary FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.legacy_auxiliary
  USING (user_id=product.request_user_id()) WITH CHECK (user_id=product.request_user_id());

UPDATE product.release_compatibility SET schema_version=30 WHERE singleton;
