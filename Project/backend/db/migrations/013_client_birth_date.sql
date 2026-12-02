-- Birthday on the client card.
-- Idempotent. clients_tenant is a row policy, so birth_date is already covered.
-- No new policy and no change to FORCE ROW LEVEL SECURITY.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS birth_date date;
