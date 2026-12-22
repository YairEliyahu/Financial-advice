-- Task due dates can raise an in-app reminder. Birthdays, next actions, and
-- follow-up meetings are computed; dismissals hide one occurrence for one user.
-- Idempotent.

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS remind_on date;

-- Office tasks can stand without a client. Portfolio tasks stay client-less
-- with a quarter key. A client task still has no quarter key.
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_subject_check;
ALTER TABLE tasks
  ADD CONSTRAINT tasks_subject_check
  CHECK (
    (client_id IS NOT NULL AND portfolio_quarter IS NULL)
    OR (client_id IS NULL AND portfolio_quarter IS NOT NULL AND char_length(btrim(portfolio_quarter)) > 0)
    OR (client_id IS NULL AND portfolio_quarter IS NULL)
  );

UPDATE tasks
SET remind_on = due_on
WHERE remind_on IS NULL;

CREATE INDEX IF NOT EXISTS tasks_remind_idx
  ON tasks (tenant_id, remind_on)
  WHERE done_at IS NULL AND remind_on IS NOT NULL;

CREATE TABLE IF NOT EXISTS reminder_dismissals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  user_id uuid NOT NULL REFERENCES users (id),
  kind text NOT NULL,
  entity_id uuid NOT NULL,
  occurs_on date NOT NULL,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, kind, entity_id, occurs_on),
  CHECK (kind IN ('task', 'birthday', 'action', 'follow_up'))
);

CREATE INDEX IF NOT EXISTS reminder_dismissals_user_idx
  ON reminder_dismissals (tenant_id, user_id, kind, occurs_on);

ALTER TABLE reminder_dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminder_dismissals FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reminder_dismissals_tenant ON reminder_dismissals;
CREATE POLICY reminder_dismissals_tenant ON reminder_dismissals
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
