import { Router } from 'express';
import { asyncHandler } from '../../app/asyncHandler.js';
import { withTenantTransaction } from '../../db/transaction.js';
import { jerusalemYearMonth } from '../dashboard/dates.js';
import { loadAnnualForecast } from './forecast.js';
import { buildForecastWorkbook } from './forecast.workbook.js';

export const forecastRouter = Router();

function yearFrom(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw == null || raw === '') return jerusalemYearMonth().year;
  if (typeof raw !== 'string' || !/^\d{4}$/.test(raw)) return null;
  const year = Number(raw);
  if (year < 2000 || year > 2200) return null;
  return year;
}

forecastRouter.get(
  '/export',
  asyncHandler(async (req, res) => {
    const tenantId = req.auth?.tenantId;
    if (!tenantId) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const year = yearFrom(req.query.year);
    if (year == null) {
      res.status(400).json({ error: 'שנה לא תקינה' });
      return;
    }
    const file = await withTenantTransaction(tenantId, async (db) => buildForecastWorkbook(await loadAnnualForecast(db, year)));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="forecast-${year}.xlsx"`);
    res.send(file);
  }),
);

forecastRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenantId = req.auth?.tenantId;
    if (!tenantId) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const year = yearFrom(req.query.year);
    if (year == null) {
      res.status(400).json({ error: 'שנה לא תקינה' });
      return;
    }
    const forecast = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
    res.json({ forecast });
  }),
);
