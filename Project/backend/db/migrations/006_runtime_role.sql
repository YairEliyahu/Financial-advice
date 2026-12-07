-- Runtime role for API requests. The table owner on Neon bypasses row-level
-- security even when it is forced, so the app must not connect as that role.
-- Idempotent. No password is stored here. Set one in Neon after this runs.
-- Migrations keep using the owner role (MIGRATION_DATABASE_URL).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shadow_app') THEN
    -- NOBYPASSRLS is the default. Naming it on an existing role needs a superuser on Neon.
    CREATE ROLE shadow_app
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOBYPASSRLS
      INHERIT;
  ELSE
    ALTER ROLE shadow_app LOGIN;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION grant_shadow_app_privileges() RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shadow_app') THEN
    RETURN;
  END IF;

  EXECUTE format('GRANT CONNECT ON DATABASE %I TO shadow_app', current_database());
  EXECUTE 'GRANT USAGE ON SCHEMA public TO shadow_app';

  -- Later migrations create tables as the owner. Re-grant after each migrate.
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM shadow_app';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO shadow_app';
  -- Physical delete is forbidden for clients, deals, rate versions, commission
  -- lines, and tasks. Logging out deletes a session. Replacing a balance
  -- reading deletes that one row and inserts the new one.
  EXECUTE 'GRANT DELETE ON TABLE sessions TO shadow_app';
  IF to_regclass('public.client_asset_balances') IS NOT NULL THEN
    EXECUTE 'GRANT DELETE ON TABLE client_asset_balances TO shadow_app';
  END IF;

  EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM shadow_app';
  EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO shadow_app';

  IF to_regprocedure('reject_client_asset_balance_update()') IS NOT NULL THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION reject_client_asset_balance_update() TO shadow_app';
  END IF;
END $$;

REVOKE ALL ON FUNCTION grant_shadow_app_privileges() FROM PUBLIC;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO shadow_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO shadow_app;

SELECT grant_shadow_app_privileges();
