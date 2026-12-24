-- Hard-delete a holding that was entered by mistake.
-- Runtime role shadow_app cannot DELETE deals, commission lines, or client_assets.
-- This definer function deletes only an unreceived mistaken holding in the current tenant.
-- Idempotent. RLS stays enabled and forced.

CREATE OR REPLACE FUNCTION forget_mistaken_client_asset(p_asset_id uuid) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tid uuid;
  deal_ids uuid[];
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN 'missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM client_assets WHERE id = p_asset_id AND tenant_id = tid
  ) THEN
    RETURN 'missing';
  END IF;

  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[])
    INTO deal_ids
  FROM deals
  WHERE asset_id = p_asset_id AND tenant_id = tid;

  IF EXISTS (
    SELECT 1 FROM deals
    WHERE id = ANY(deal_ids) AND tenant_id = tid AND received_agorot > 0
  ) THEN
    RETURN 'receipt';
  END IF;

  IF EXISTS (
    SELECT 1 FROM expected_deals
    WHERE linked_deal_id = ANY(deal_ids) AND tenant_id = tid AND status = 'executed'
  ) THEN
    RETURN 'linked';
  END IF;

  IF EXISTS (
    SELECT 1 FROM sales_follow_ups
    WHERE linked_deal_id = ANY(deal_ids) AND tenant_id = tid AND status = 'won'
  ) THEN
    RETURN 'linked';
  END IF;

  IF COALESCE(array_length(deal_ids, 1), 0) > 0 THEN
    UPDATE expected_deals
      SET linked_deal_id = NULL
      WHERE linked_deal_id = ANY(deal_ids) AND tenant_id = tid;
    UPDATE sales_follow_ups
      SET linked_deal_id = NULL
      WHERE linked_deal_id = ANY(deal_ids) AND tenant_id = tid;
    DELETE FROM commission_lines
      WHERE deal_id = ANY(deal_ids) AND tenant_id = tid AND kind = 'clawback';
    DELETE FROM commission_lines
      WHERE deal_id = ANY(deal_ids) AND tenant_id = tid;
    DELETE FROM deals
      WHERE id = ANY(deal_ids) AND tenant_id = tid;
  END IF;

  UPDATE tasks SET asset_id = NULL WHERE asset_id = p_asset_id AND tenant_id = tid;
  DELETE FROM client_asset_balances WHERE asset_id = p_asset_id AND tenant_id = tid;
  DELETE FROM client_assets WHERE id = p_asset_id AND tenant_id = tid;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION forget_mistaken_client_asset(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forget_mistaken_client_asset(uuid) TO shadow_app;

ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE client_asset_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_asset_balances FORCE ROW LEVEL SECURITY;
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;
ALTER TABLE commission_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE commission_lines FORCE ROW LEVEL SECURITY;

SELECT grant_shadow_app_privileges();
GRANT EXECUTE ON FUNCTION forget_mistaken_client_asset(uuid) TO shadow_app;
