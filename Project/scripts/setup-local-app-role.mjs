// Local test role only. Creates shadow_app the way production migrations do:
// LOGIN, NOSUPERUSER, NOBYPASSRLS, and the grants in grant_shadow_app_privileges().
// The password comes from SHADOW_APP_PASSWORD and is never written to disk.
// Refuses any *.neon.tech host. Run migrations first so the grant function exists.
//
//   SHADOW_APP_PASSWORD=... TEST_DATABASE_URL=postgresql://yaireliyahu@127.0.0.1:5432/shadow_test \
//     node scripts/setup-local-app-role.mjs

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'backend/package.json'));
const pg = require('pg');

function assertLocal(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a postgres URL');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'neon.tech' || host.endsWith('.neon.tech')) {
    throw new Error(`Refusing to configure shadow_app on ${host}`);
  }
  const database = url.pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/test|e2e/i.test(database)) {
    throw new Error('TEST_DATABASE_URL database name must include "test" or "e2e"');
  }
  return database;
}

const connectionString = process.env.TEST_DATABASE_URL?.trim() || process.env.MIGRATION_DATABASE_URL?.trim();
const password = process.env.SHADOW_APP_PASSWORD ?? '';
if (!connectionString) throw new Error('TEST_DATABASE_URL is required (owner connection, local only)');
if (!password) throw new Error('SHADOW_APP_PASSWORD is required and must not be committed');
const database = assertLocal(connectionString);

const client = new pg.Client({ connectionString });
await client.connect();
try {
  const superuser = await client.query(
    `SELECT rolsuper FROM pg_roles WHERE rolname = current_user`,
  );
  if (!superuser.rows[0]?.rolsuper) {
    throw new Error('The owner connection must be a superuser to set NOBYPASSRLS');
  }
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shadow_app') THEN
        CREATE ROLE shadow_app
          LOGIN
          NOSUPERUSER
          NOCREATEDB
          NOCREATEROLE
          NOBYPASSRLS
          INHERIT;
      END IF;
    END $$;
  `);
  const passwordSql = await client.query(
    `SELECT format(
       'ALTER ROLE shadow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT PASSWORD %L',
       $1::text
     ) AS sql`,
    [password],
  );
  await client.query(passwordSql.rows[0].sql);
  const grant = await client.query(
    `SELECT to_regprocedure('public.grant_shadow_app_privileges()') IS NOT NULL AS ok`,
  );
  if (!grant.rows[0]?.ok) {
    throw new Error('grant_shadow_app_privileges() is missing. Run npm run migrate as the owner first.');
  }
  await client.query(`SELECT grant_shadow_app_privileges()`);
  const role = await client.query(
    `SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'shadow_app'`,
  );
  const row = role.rows[0];
  if (!row?.rolcanlogin || row.rolsuper || row.rolbypassrls) {
    throw new Error('shadow_app is not LOGIN NOSUPERUSER NOBYPASSRLS');
  }
  console.log(`shadow_app is ready on ${database} (LOGIN, NOSUPERUSER, NOBYPASSRLS).`);
  console.log('Point TEST_APP_DATABASE_URL at postgresql://shadow_app@127.0.0.1:5432/' + database);
} finally {
  await client.end();
}
