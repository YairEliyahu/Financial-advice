-- ייפוי כוח on a client product: no scope and no clawback.
-- Trailing follows מינוי סוכן ללא העברה: none at an investment house, trailing only at an insurer.
-- Idempotent. RLS stays forced.

ALTER TABLE client_assets ADD COLUMN IF NOT EXISTS is_power_of_attorney boolean NOT NULL DEFAULT false;

ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_assets FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_assets_tenant ON client_assets;
CREATE POLICY client_assets_tenant ON client_assets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
