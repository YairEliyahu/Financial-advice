-- Archive and restore are not reconstructable from clients.archived_at,
-- which stores only the current state. Other timeline rows come from
-- deals, expected deals, tasks, and balance readings.

CREATE TABLE IF NOT EXISTS client_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  client_id uuid NOT NULL REFERENCES clients (id),
  kind text NOT NULL,
  happened_at timestamptz NOT NULL DEFAULT now(),
  label_he text NOT NULL,
  CHECK (kind IN ('archived', 'restored')),
  CHECK (char_length(label_he) BETWEEN 1 AND 200)
);

CREATE INDEX IF NOT EXISTS client_activity_client_idx
  ON client_activity (tenant_id, client_id, happened_at DESC);

ALTER TABLE client_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_activity FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_activity_tenant ON client_activity;
CREATE POLICY client_activity_tenant ON client_activity
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
