import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function applyDatabase(pool: pg.Pool): Promise<void> {
  const schema = await readFile(path.join(here, 'schema.sql'), 'utf8');
  await pool.query(schema);
  const migrationsDir = path.join(here, 'migrations');
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
    console.log(`Applied ${file}`);
  }
  const grants = await pool.query<{ ok: boolean }>(
    `SELECT to_regprocedure('grant_shadow_app_privileges()') IS NOT NULL AS ok`,
  );
  if (grants.rows[0]?.ok) {
    await pool.query(`SELECT grant_shadow_app_privileges()`);
  }
}
