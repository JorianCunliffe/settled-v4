BEGIN;
ALTER TABLE IF EXISTS public.member_organisations ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE SCHEMA IF NOT EXISTS buying;
SET LOCAL search_path=buying, public;
CREATE TABLE IF NOT EXISTS buying.accounts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, legacy text NOT NULL,
 UNIQUE(kind,legacy));
CREATE TABLE IF NOT EXISTS buying.review(
 phone_id text, email_id text, resolved_at timestamptz, PRIMARY KEY(phone_id,email_id));
DO $$
DECLARE t text; p text; e text;
BEGIN
 FOREACH t IN ARRAY ARRAY['users','phone_users','email_users'] LOOP
 IF EXISTS (select from pg_attribute where attrelid=to_regclass('public.'||t) and attname='phone' and not attisdropped) THEN
 IF p IS NOT NULL THEN RAISE EXCEPTION 'Duplicate phone store. Review identities'; END IF;
 p:=t;
 EXECUTE format('insert into buying.accounts(kind, legacy) select ''phone'',id::text from public.%I on conflict do nothing',t);
 END IF;
 IF EXISTS (select from pg_attribute where attrelid=to_regclass('public.'||t) and attname='password_hash' and not attisdropped) THEN
 IF e IS NOT NULL THEN RAISE EXCEPTION 'Duplicate email store. Review identities'; END IF;
 e:=t;
 EXECUTE format('insert into buying.accounts(kind, legacy) select ''email'',id::text from public.%I on conflict do nothing',t);
 END IF;
 END LOOP;
 IF p IS NOT NULL AND e IS NOT NULL THEN
 EXECUTE format('insert into buying.review select a.id::text,b.id::text from public.%I a join public.%I b on a.phone=b.phone_number or a.id::text=b.id::text on conflict do nothing',p,e);
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS buying.hosts(
 id text PRIMARY KEY, name text NOT NULL, agreement jsonb NOT NULL,
 state text NOT NULL DEFAULT 'paused', revision int NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS buying.grants(
 actor uuid REFERENCES accounts, role text, scope text, until_at timestamptz NOT NULL,
 PRIMARY KEY(actor,role,scope));
CREATE TABLE IF NOT EXISTS buying.audit(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid NOT NULL, action text NOT NULL,
 subject text, reason text, at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS buying.replays(
 actor uuid, operation text, key text, fingerprint text NOT NULL, result jsonb NOT NULL,
 PRIMARY KEY(actor,operation,key));
CREATE TABLE IF NOT EXISTS buying.agreements(host text,revision integer,terms jsonb,state text,PRIMARY KEY(host,revision));
REVOKE ALL ON SCHEMA buying FROM PUBLIC;
COMMIT;
