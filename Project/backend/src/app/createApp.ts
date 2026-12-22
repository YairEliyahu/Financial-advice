import cors from 'cors';
import express from 'express';
import { errorMiddleware } from './errorMiddleware.js';
import { allowHealthDb } from './healthDbLimit.js';
import { currentDatabaseRole } from '../db/pool.js';
import { agreementsRouter } from '../modules/agreements/agreements.controller.js';
import { assetsRouter, clientAssetsRouter } from '../modules/assets/assets.controller.js';
import { authRouter, requireAuth } from '../modules/auth/auth.controller.js';
import { clientsRouter } from '../modules/clients/clients.controller.js';
import { commissionRouter, dealsRouter } from '../modules/deals/deals.controller.js';
import { dashboardRouter } from '../modules/dashboard/dashboard.controller.js';
import { expectedRouter } from '../modules/expected/expected.controller.js';
import { followUpsRouter } from '../modules/followups/followups.controller.js';
import { targetsRouter } from '../modules/targets/targets.controller.js';
import { feedbackRouter } from '../modules/feedback/feedback.controller.js';
import { forecastRouter } from '../modules/forecast/forecast.controller.js';
import { manufacturersRouter } from '../modules/manufacturers/manufacturers.controller.js';
import { birthdaysRouter, portfolioRouter } from '../modules/portfolio/portfolio.controller.js';
import { remindersRouter } from '../modules/reminders/reminders.controller.js';
import { settingsRouter } from '../modules/settings/settings.controller.js';
import { clientTasksRouter, taskKindsRouter, tasksRouter } from '../modules/tasks/tasks.controller.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000',
      credentials: true,
    }),
  );
  app.use(express.json());
  app.use((req, res, next) => {
    const started = performance.now();
    res.on('finish', () => {
      const ms = Math.round(performance.now() - started);
      if (ms > 800) console.warn(`slow_request ${req.method} ${req.path} ${ms}ms status ${res.statusCode}`);
    });
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/health/db', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!allowHealthDb(ip)) {
      res.status(429).json({ error: 'יותר מדי בקשות' });
      return;
    }
    try {
      res.json({ role: await currentDatabaseRole() });
    } catch {
      res.status(503).json({ error: 'מסד הנתונים לא זמין' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/clients', requireAuth, clientsRouter);
  app.use('/api/clients', requireAuth, clientAssetsRouter);
  app.use('/api/clients', requireAuth, clientTasksRouter);
  app.use('/api/tasks', requireAuth, tasksRouter);
  app.use('/api/assets', requireAuth, assetsRouter);
  app.use('/api/deals', requireAuth, dealsRouter);
  app.use('/api/commission', requireAuth, commissionRouter);
  app.use('/api/dashboard', requireAuth, dashboardRouter);
  app.use('/api/portfolio', requireAuth, portfolioRouter);
  app.use('/api/birthdays', requireAuth, birthdaysRouter);
  app.use('/api/reminders', requireAuth, remindersRouter);
  app.use('/api/expected-deals', requireAuth, expectedRouter);
  app.use('/api/targets', requireAuth, targetsRouter);
  app.use('/api/follow-ups', requireAuth, followUpsRouter);
  app.use('/api/forecast', requireAuth, forecastRouter);
  app.use('/api/agreements', requireAuth, agreementsRouter);
  app.use('/api/manufacturers', requireAuth, manufacturersRouter);
  app.use('/api/feedback', requireAuth, feedbackRouter);
  app.use('/api/settings', requireAuth, settingsRouter);
  app.use('/api/settings', requireAuth, taskKindsRouter);

  app.use(errorMiddleware);
  return app;
}
