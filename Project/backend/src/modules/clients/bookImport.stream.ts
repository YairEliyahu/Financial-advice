import type { Request, Response } from 'express';
import { domainErrorText } from '../../app/errorMiddleware.js';
import type { ImportProgress, ImportStage } from './importProgress.js';

export const IMPORT_NOT_SAVED = 'שום דבר לא נשמר, אפשר לנסות שוב';

export interface ImportFailAfter {
  stage: Extract<ImportStage, 'clients' | 'products' | 'deals'>;
  count: number;
}

export function wantsNdjson(req: Request): boolean {
  return (req.headers.accept ?? '').includes('application/x-ndjson');
}

/** Pace and a forced failure exist only for the local test server. Production ignores both headers. */
export function e2eImportHook(req: Request): { failAfter?: ImportFailAfter; paceMs: number } {
  if (process.env.E2E_IMPORT_FAIL !== '1') return { paceMs: 0 };
  const fail = req.header('x-import-fail-after') ?? '';
  const match = /^(clients|products|deals):(\d+)$/.exec(fail);
  const pace = Number(req.header('x-import-pace-ms') ?? '0');
  return {
    ...(match ? { failAfter: { stage: match[1] as ImportFailAfter['stage'], count: Number(match[2]) } } : {}),
    paceMs: Number.isFinite(pace) ? Math.min(Math.max(pace, 0), 2000) : 0,
  };
}

export async function writeImportStream(
  req: Request,
  res: Response,
  mode: 'preview' | 'commit',
  paceMs: number,
  run: (onProgress: (event: ImportProgress) => Promise<void>) => Promise<Record<string, unknown>>,
): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let aborted = false;
  res.on('close', () => {
    if (!res.writableEnded) aborted = true;
  });
  const send = (event: unknown) => {
    if (aborted || res.writableEnded) return;
    const line = JSON.stringify(event);
    // Pad past common proxy buffers so each stage is delivered before the commit finishes.
    const padded = line.length >= 2048 ? line : line + ' '.repeat(2048 - line.length);
    res.write(`${padded}\n`);
  };
  try {
    const payload = await run(async (event) => {
      if (aborted) throw new Error('IMPORT_ABORTED');
      send({ type: 'progress', ...event });
      if (paceMs > 0) await new Promise((resolve) => setTimeout(resolve, paceMs));
    });
    send({ type: 'result', ...payload });
  } catch (error) {
    const detail = domainErrorText(error);
    send({
      type: 'error',
      message: mode === 'commit' || aborted ? IMPORT_NOT_SAVED : detail,
      detail,
    });
  } finally {
    if (!res.writableEnded) res.end();
  }
}
