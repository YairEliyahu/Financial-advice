-- In-app feedback. The body is the note the advisor typed. It is not a copy of
-- a form or of client records. Idempotent.

CREATE TABLE IF NOT EXISTS feedback_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  user_id uuid NOT NULL REFERENCES users (id),
  path text NOT NULL,
  screen_title text NOT NULL,
  kind text,
  body text NOT NULL,
  viewport text NOT NULL,
  app_version text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK (char_length(path) BETWEEN 1 AND 500),
  CHECK (char_length(screen_title) BETWEEN 1 AND 120),
  CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  CHECK (kind IS NULL OR kind IN ('bug', 'improvement', 'question')),
  CHECK (status IN ('open', 'done')),
  CHECK (viewport ~ '^[0-9]{2,5}x[0-9]{2,5}$'),
  CHECK (
    (status = 'open' AND resolved_at IS NULL)
    OR (status = 'done' AND resolved_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS feedback_notes_tenant_created_idx
  ON feedback_notes (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS feedback_notes_user_created_idx
  ON feedback_notes (user_id, created_at DESC);

ALTER TABLE feedback_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback_notes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feedback_notes_tenant ON feedback_notes;
CREATE POLICY feedback_notes_tenant ON feedback_notes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
