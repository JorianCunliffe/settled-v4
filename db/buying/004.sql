BEGIN;
SET LOCAL search_path=buying,pg_catalog;
CREATE TABLE IF NOT EXISTS passes(id uuid PRIMARY KEY default gen_random_uuid(),actor uuid,provider text,state text default 'requested',revision int default 1,link text,expires timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS active_pass ON passes(actor,provider) WHERE state<>'revoked';
CREATE TABLE IF NOT EXISTS cash(source text PRIMARY KEY,home uuid,booking uuid references orders,kind text,amount bigint,minutes int,evidence text,terms text,at timestamptz default now());
CREATE TABLE IF NOT EXISTS suppressed(actor uuid PRIMARY KEY,reason text);
CREATE TABLE IF NOT EXISTS delivery_events(id text PRIMARY KEY,message uuid references outbox,state text,at timestamptz default now());
CREATE OR REPLACE FUNCTION refresh_benefit() returns trigger language plpgsql as $$
BEGIN
 UPDATE buying.passes set revision=revision+1 where actor=new.actor and state<>'revoked';
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER refresh_member_pass AFTER UPDATE OF state,returned,paid ON orders FOR EACH ROW EXECUTE FUNCTION refresh_benefit();
COMMIT;
