-- A logged contact is a timeline row. next_contact_on stays the open-task date
-- and is not edited here. Idempotent. RLS stays forced.

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'public.client_activity'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE client_activity DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE client_activity
  ADD CONSTRAINT client_activity_kind_check
  CHECK (kind IN ('archived', 'restored', 'imported', 'left', 'contact'));

ALTER TABLE client_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_activity FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_activity_tenant ON client_activity;
CREATE POLICY client_activity_tenant ON client_activity
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
