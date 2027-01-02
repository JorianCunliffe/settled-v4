-- Additive. No environment marker, credentials or grants are seeded.
BEGIN;
CREATE SCHEMA IF NOT EXISTS ops;
REVOKE ALL ON SCHEMA ops FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ops.environment (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 mode text NOT NULL CHECK(mode IN ('live','synthetic'))
);
CREATE TABLE IF NOT EXISTS ops.keys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 digest text UNIQUE NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 principal text NOT NULL CHECK (principal <> 'demo-seller'),
 role text NOT NULL CHECK(role IN ('admin','coordinator')),
 kind text NOT NULL CHECK(kind IN ('sale','order','lab')),
 tenant text NOT NULL CHECK(length(tenant) BETWEEN 1 AND 100),
 pool text NOT NULL DEFAULT '',
 delegate text, scopes text[] NOT NULL,
 issued timestamptz NOT NULL DEFAULT now(),
 expires timestamptz NOT NULL CHECK(expires > issued AND expires <= issued + interval '30 days'),
 revoked timestamptz,
 CHECK ((kind='order')=(pool<>''))
);
CREATE TABLE IF NOT EXISTS ops.quota (
 credential uuid PRIMARY KEY REFERENCES ops.keys, minute timestamptz NOT NULL, hits int NOT NULL
);
CREATE TABLE IF NOT EXISTS ops.plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), credential uuid NOT NULL REFERENCES ops.keys,
 request_id uuid NOT NULL, body jsonb NOT NULL, binding text NOT NULL, approved_by text,
 expires timestamptz NOT NULL DEFAULT now()+interval '5 minutes', result jsonb,
 UNIQUE(credential,request_id)
);
CREATE TABLE IF NOT EXISTS ops.triage (
 kind text, tenant text, pool text, resource uuid, owner text, version bigint NOT NULL DEFAULT 1,
 PRIMARY KEY(kind,tenant,pool,resource)
);
CREATE TABLE IF NOT EXISTS ops.audit (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, credential uuid NOT NULL REFERENCES ops.keys,
 principal text NOT NULL, resource uuid NOT NULL, action text NOT NULL, reason text NOT NULL,
 plan uuid NOT NULL REFERENCES ops.plans, phase text NOT NULL, at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ops.jobs (
 id uuid PRIMARY KEY REFERENCES ops.plans, credential uuid NOT NULL REFERENCES ops.keys,
 suite text NOT NULL CHECK(suite IN ('contracts','fees')), created timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','passed','failed','expired')), result jsonb
);
CREATE INDEX IF NOT EXISTS ops_audit_credential ON ops.audit(credential,seq);
CREATE INDEX IF NOT EXISTS ops_jobs_credential ON ops.jobs(credential,created);
COMMIT;
