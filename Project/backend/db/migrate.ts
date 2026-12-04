import 'dotenv/config';
import pg from 'pg';
import { applyDatabase } from './apply.js';

async function main(): Promise<void> {
  // Migrations never read APP_DATABASE_URL. That variable is only the runtime role.
  const connectionString = process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required');
  }
  if (!process.env.MIGRATION_DATABASE_URL?.trim()) {
    console.warn(
      'MIGRATION_DATABASE_URL is unset, so migrate is using DATABASE_URL. In Neon and Vercel, set MIGRATION_DATABASE_URL to the owner role and DATABASE_URL to shadow_app.',
    );
  }

  const pool = new pg.Pool({ connectionString });
  try {
    await applyDatabase(pool);
    console.log('Schema applied.');
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
