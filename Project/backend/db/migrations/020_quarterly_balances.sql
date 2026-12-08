-- Quarterly portfolio readings reuse client_asset_balances.
-- A new as_of inserts. The same as_of is corrected by deleting that row
-- and inserting the replacement. One portfolio task exists per tenant and quarter.

ALTER TABLE client_asset_balances DROP CONSTRAINT IF EXISTS client_asset_balances_source_check;
ALTER TABLE client_asset_balances
  ADD CONSTRAINT client_asset_balances_source_check
  CHECK (source IN ('reading', 'import', 'cancel', 'correction', 'quarterly', 'manual'));

ALTER TABLE tasks ALTER COLUMN client_id DROP NOT NULL;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS portfolio_quarter text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasks_subject_check'
  ) THEN
    ALTER TABLE tasks
      ADD CONSTRAINT tasks_subject_check
      CHECK (
        (client_id IS NOT NULL AND portfolio_quarter IS NULL)
        OR (client_id IS NULL AND portfolio_quarter IS NOT NULL AND char_length(btrim(portfolio_quarter)) > 0)
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS tasks_portfolio_quarter_uidx
  ON tasks (tenant_id, portfolio_quarter)
  WHERE portfolio_quarter IS NOT NULL;

CREATE OR REPLACE FUNCTION seed_task_kinds_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO task_kinds (tenant_id, name_he, key, sort, active)
  SELECT tid, seed.name_he, seed.key, seed.sort, true
  FROM (VALUES
    ('שיחה', 'call', 1),
    ('פגישה', 'meeting', 2),
    ('מעקב', 'follow_up', 3),
    ('שימור', 'retention', 4),
    ('עדכון תיקים', 'portfolio', 5)
  ) AS seed(name_he, key, sort)
  ON CONFLICT (tenant_id, key) DO NOTHING;
END $$;

DO $$
DECLARE
  tid uuid;
BEGIN
  FOR tid IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tid::text, true);
    PERFORM seed_task_kinds_for_current_tenant();
  END LOOP;
END $$;

SELECT grant_shadow_app_privileges();
