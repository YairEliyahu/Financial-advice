import { writeFile } from 'node:fs/promises';
import { realisticWideBook } from './wideBook.js';

const out = process.argv[2];
if (!out) throw new Error('path required');
await writeFile(out, await realisticWideBook());
