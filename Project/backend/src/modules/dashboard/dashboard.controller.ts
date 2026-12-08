import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { saveQuietDays, saveRevenueTarget } from '../targets/targets.service.js';
import { isoAddDays, jerusalemYearMonth, type DashboardRange } from './dates.js';
import * as dashboardService from './dashboard.service.js';

const RANGES = ['month', 'previous', 'quarter', 'year', 'ytd', 'custom'] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const dashboardRouter = Router();

dashboardRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const requested = req.query.month;
    let year: number;
    let month: number;
    if (requested == null || requested === '') {
      const current = jerusalemYearMonth();
      year = current.year;
      month = current.month;
    } else if (typeof requested === 'string' && /^\d{4}-\d{2}$/.test(requested)) {
      year = Number(requested.slice(0, 4));
      month = Number(requested.slice(5, 7));
      if (month < 1 || month > 12) {
        res.status(400).json({ error: 'חודש לא תקין' });
        return;
      }
    } else {
      res.status(400).json({ error: 'חודש לא תקין' });
      return;
    }
    const requestedRange = req.query.range;
    let range: DashboardRange = 'month';
    if (requestedRange != null && requestedRange !== '') {
      if ((RANGES as readonly string[]).includes(String(requestedRange))) {
        range = requestedRange as DashboardRange;
      } else {
        res.status(400).json({ error: 'טווח לא תקין' });
        return;
      }
    }
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    let custom: { from: string; to: string } | undefined;
    if (range === 'custom') {
      if (!day.safeParse(from).success || !day.safeParse(to).success || from > to) {
        res.status(400).json({ error: 'טווח לא תקין' });
        return;
      }
      if (isoAddDays(from, 800) < to) {
        res.status(400).json({ error: 'טווח לא תקין' });
        return;
      }
      custom = { from, to };
      if (req.query.month == null || req.query.month === '') {
        year = Number(to.slice(0, 4));
        month = Number(to.slice(5, 7));
      }
    }
    const track = typeof req.query.track === 'string' ? req.query.track : '';
    const trackId = z.string().uuid().safeParse(track).success ? track : null;
    const payload = await dashboardService.dashboard(auth.tenantId, year, month, range, custom, trackId);
    res.json(payload);
  }),
);

dashboardRouter.put(
  '/revenue-target',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const parsed = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), shekels: z.string().regex(/^\d+(\.\d{1,2})?$/) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'יעד ההכנסה לא תקין' });
      return;
    }
    res.json(await saveRevenueTarget(auth.tenantId, parsed.data.month, parsed.data.shekels));
  }),
);

dashboardRouter.put(
  '/quiet-days',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const parsed = z.object({ days: z.number().int().min(1).max(3650) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'מספר הימים לא תקין' });
      return;
    }
    res.json(await saveQuietDays(auth.tenantId, parsed.data.days));
  }),
);
