-- Phase 5 tasks. Idempotent. Done is a timestamp; rows are not deleted.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_contact_on date;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_contact_on date;

CREATE TABLE IF NOT EXISTS task_kinds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  key text NOT NULL,
  sort integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, key)
);

CREATE INDEX IF NOT EXISTS task_kinds_tenant_idx ON task_kinds (tenant_id, sort);

CREATE TABLE IF NOT EXISTS tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  client_id uuid NOT NULL REFERENCES clients (id),
  asset_id uuid REFERENCES client_assets (id),
  task_kind_id uuid NOT NULL REFERENCES task_kinds (id),
  title text NOT NULL,
  due_on date NOT NULL,
  done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(btrim(title)) > 0)
);

CREATE INDEX IF NOT EXISTS tasks_tenant_due_idx ON tasks (tenant_id, due_on);
CREATE INDEX IF NOT EXISTS tasks_client_open_idx ON tasks (client_id, due_on) WHERE done_at IS NULL;

ALTER TABLE task_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_kinds FORCE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS task_kinds_tenant ON task_kinds;
CREATE POLICY task_kinds_tenant ON task_kinds
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tasks_tenant ON tasks;
CREATE POLICY tasks_tenant ON tasks
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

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
    ('שימור', 'retention', 4)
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
