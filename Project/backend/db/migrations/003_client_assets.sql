-- Phase 3 client assets and insert-only balance history.
-- Idempotent. A new reading is a new row. Updates of past readings are rejected.

CREATE TABLE IF NOT EXISTS client_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  client_id uuid NOT NULL REFERENCES clients (id),
  product_id uuid NOT NULL REFERENCES products (id),
  variant_id uuid REFERENCES product_variants (id),
  institution_id uuid NOT NULL REFERENCES manufacturers (id),
  track_name text,
  managed_by_me boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active',
  opened_on date NOT NULL,
  closed_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('active', 'transferred', 'closed')),
  CHECK (
    (status = 'closed' AND closed_on IS NOT NULL AND closed_on >= opened_on)
    OR (status <> 'closed' AND closed_on IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS client_assets_client_idx ON client_assets (client_id, opened_on);
CREATE INDEX IF NOT EXISTS client_assets_tenant_idx ON client_assets (tenant_id);

CREATE TABLE IF NOT EXISTS client_asset_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  asset_id uuid NOT NULL REFERENCES client_assets (id),
  as_of date NOT NULL,
  balance_agorot bigint,
  management_fee_rate numeric(8, 6),
  monthly_deposit_agorot bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, as_of),
  CHECK (balance_agorot IS NULL OR balance_agorot >= 0),
  CHECK (monthly_deposit_agorot IS NULL OR monthly_deposit_agorot >= 0),
  CHECK (management_fee_rate IS NULL OR (management_fee_rate >= 0 AND management_fee_rate <= 1))
);

CREATE INDEX IF NOT EXISTS client_asset_balances_asset_idx ON client_asset_balances (asset_id, as_of);

ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE client_asset_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_asset_balances FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_assets_tenant ON client_assets;
CREATE POLICY client_assets_tenant ON client_assets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS client_asset_balances_tenant ON client_asset_balances;
CREATE POLICY client_asset_balances_tenant ON client_asset_balances
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION reject_client_asset_balance_update() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'balance history is insert-only';
END $$;

DROP TRIGGER IF EXISTS client_asset_balances_no_update ON client_asset_balances;
CREATE TRIGGER client_asset_balances_no_update
  BEFORE UPDATE ON client_asset_balances
  FOR EACH ROW EXECUTE PROCEDURE reject_client_asset_balance_update();
