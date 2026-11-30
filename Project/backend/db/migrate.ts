import 'dotenv/config';
import { closePool, getPool } from '../src/db/pool.js';
import { applyDatabase } from './apply.js';

async function main(): Promise<void> {
  const pool = getPool();
  await applyDatabase(pool);
  console.log('Schema applied.');
  await closePool();
}

main().catch(async (error: unknown) => {
  console.error(error);
  await closePool();
  process.exit(1);
});
