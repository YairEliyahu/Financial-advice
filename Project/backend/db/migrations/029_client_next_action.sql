-- Next action is a short reminder on the client, separate from next_contact_on
-- (that date is overwritten from open tasks). Nullable. Idempotent.
-- Existing clients RLS still covers these columns. Latest activity stays computed
-- from the timeline and is not stored here.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_action_text text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_action_date date;

ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_next_action_text_len;
ALTER TABLE clients
  ADD CONSTRAINT clients_next_action_text_len
  CHECK (next_action_text IS NULL OR char_length(next_action_text) BETWEEN 1 AND 120);

CREATE INDEX IF NOT EXISTS clients_next_action_idx
  ON clients (tenant_id, next_action_date)
  WHERE next_action_date IS NOT NULL AND archived_at IS NULL;

-- Timeline lookups filter deals and completed tasks by client. Those columns
-- had no supporting index, so the clients list scanned them per row.
CREATE INDEX IF NOT EXISTS deals_client_date_idx ON deals (client_id, deal_date DESC);
CREATE INDEX IF NOT EXISTS tasks_client_done_idx ON tasks (client_id, done_at DESC) WHERE done_at IS NOT NULL;

SELECT grant_shadow_app_privileges();
