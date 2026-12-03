CREATE TABLE product.generation_usage (
 user_id UUID NOT NULL REFERENCES product.users(id) ON DELETE CASCADE,
 job_id UUID NOT NULL,
 units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 5),
 usage JSONB,
 reported_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,job_id),
 FOREIGN KEY(user_id,job_id) REFERENCES product.jobs(user_id,id) ON DELETE CASCADE
);
CREATE INDEX generation_owner_time_idx ON product.generation_usage(user_id,created_at);
ALTER TABLE product.generation_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.generation_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_rows ON product.generation_usage USING(user_id=product.request_user_id()) WITH CHECK(user_id=product.request_user_id());
