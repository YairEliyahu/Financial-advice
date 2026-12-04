-- One-time deposit (including a transfer-in) on a holding balance reading.
-- Idempotent. Monthly deposit stays a separate column.

ALTER TABLE client_asset_balances
  ADD COLUMN IF NOT EXISTS one_time_deposit_agorot bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'client_asset_balances_one_time_deposit_agorot_check'
  ) THEN
    ALTER TABLE client_asset_balances
      ADD CONSTRAINT client_asset_balances_one_time_deposit_agorot_check
      CHECK (one_time_deposit_agorot IS NULL OR one_time_deposit_agorot >= 0);
  END IF;
END $$;
