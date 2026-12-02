-- Soft-delete clients. Idempotent. Existing RLS policies are unchanged:
-- archive is a column on clients, not a new table and not a physical delete.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS archived_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'is_archived'
  ) THEN
    ALTER TABLE clients
      ADD COLUMN is_archived boolean
      GENERATED ALWAYS AS (archived_at IS NOT NULL) STORED;
  END IF;
END $$;

DROP INDEX IF EXISTS clients_active_name_idx;
CREATE UNIQUE INDEX clients_active_name_idx
  ON clients (tenant_id, normalized_name)
  WHERE merged_into_client_id IS NULL AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS clients_archived_idx
  ON clients (tenant_id, archived_at)
  WHERE archived_at IS NOT NULL;
