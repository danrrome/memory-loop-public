ALTER TABLE product.jobs DROP CONSTRAINT jobs_kind_check;
ALTER TABLE product.jobs ADD CONSTRAINT jobs_kind_check CHECK(kind IN ('import','dictionary','audio','image','export'));
ALTER TABLE product.jobs ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 ADD COLUMN max_attempts integer NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 5),
 ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN lease_token uuid, ADD COLUMN lease_until timestamptz,
 ADD COLUMN external_started_at timestamptz,
 ADD COLUMN progress integer NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
 ADD COLUMN result jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(result)='object'),
 ADD COLUMN error_code text, ADD COLUMN completed_at timestamptz;
CREATE INDEX jobs_ready_idx ON product.jobs(status,available_at,created_at,id);
