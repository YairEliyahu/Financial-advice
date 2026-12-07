-- Policy number identifies a holding together with client, institution, and product.
-- Import activity is a timeline row. The uploaded workbook is not stored.

ALTER TABLE client_assets ADD COLUMN IF NOT EXISTS policy_number text;

ALTER TABLE client_assets DROP CONSTRAINT IF EXISTS client_assets_policy_number_len;
ALTER TABLE client_assets
  ADD CONSTRAINT client_assets_policy_number_len
  CHECK (policy_number IS NULL OR char_length(policy_number) BETWEEN 1 AND 80);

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
  CHECK (kind IN ('archived', 'restored', 'imported'));

SELECT grant_shadow_app_privileges();
