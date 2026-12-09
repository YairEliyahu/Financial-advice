import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { planImport } from './importPlan.js';
import { defaultReviewPatterns } from './names.js';
import { readClientNameColumn } from './workbook.js';

const dryRun = process.argv.includes('--dry-run');
const fileFlag = process.argv.indexOf('--file');
const fileArg = fileFlag >= 0 ? process.argv[fileFlag + 1] : undefined;
const filePath = path.resolve(fileArg && fileArg.length > 0 ? fileArg : 'data/import/רשימת לקוחות.xlsx');

const buffer = await readFile(filePath);

if (dryRun) {
  const rows = await readClientNameColumn(buffer);
  const plan = planImport({
    rows,
    patterns: defaultReviewPatterns,
    existing: [],
    contentHash: createHash('sha256').update(buffer).digest('hex'),
    knownHashes: [],
  });
  console.log(
    JSON.stringify({
      totalRows: plan.totalRows,
      uniqueClients: plan.uniqueClients,
      merged: plan.merged,
      needsReview: plan.needsReview,
      skipped: plan.skipped,
    }),
  );
} else {
  await import('dotenv/config');
  const { importClientWorkbook } = await import('./clients.service.js');
  const { closePool } = await import('../../db/pool.js');
  const tenantId = process.env.PILOT_TENANT_ID ?? '11111111-1111-4111-8111-111111111111';
  try {
    const summary = await importClientWorkbook(tenantId, buffer, path.basename(filePath));
    const { reviews: _reviews, ...counts } = summary;
    console.log(JSON.stringify(counts));
  } finally {
    await closePool();
  }
}
