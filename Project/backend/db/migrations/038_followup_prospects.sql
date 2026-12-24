-- Prospect follow-ups: a meeting can be logged with a free-text name before the
-- person is a client. Idempotent. RLS stays enabled and forced.

ALTER TABLE sales_follow_ups ALTER COLUMN client_id DROP NOT NULL;

ALTER TABLE sales_follow_ups ADD COLUMN IF NOT EXISTS prospect_name text;
ALTER TABLE sales_follow_ups ADD COLUMN IF NOT EXISTS prospect_phone text;

ALTER TABLE sales_follow_ups DROP CONSTRAINT IF EXISTS sales_follow_ups_check;
ALTER TABLE sales_follow_ups DROP CONSTRAINT IF EXISTS sales_follow_ups_party_check;
ALTER TABLE sales_follow_ups
  ADD CONSTRAINT sales_follow_ups_party_check
  CHECK (client_id IS NOT NULL OR NULLIF(TRIM(prospect_name), '') IS NOT NULL);

ALTER TABLE sales_follow_ups DROP CONSTRAINT IF EXISTS sales_follow_ups_prospect_name_check;
ALTER TABLE sales_follow_ups
  ADD CONSTRAINT sales_follow_ups_prospect_name_check
  CHECK (prospect_name IS NULL OR char_length(prospect_name) <= 120);

ALTER TABLE sales_follow_ups DROP CONSTRAINT IF EXISTS sales_follow_ups_prospect_phone_check;
ALTER TABLE sales_follow_ups
  ADD CONSTRAINT sales_follow_ups_prospect_phone_check
  CHECK (prospect_phone IS NULL OR char_length(prospect_phone) <= 40);

ALTER TABLE sales_follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_follow_ups FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_follow_ups_tenant ON sales_follow_ups;
CREATE POLICY sales_follow_ups_tenant ON sales_follow_ups
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
