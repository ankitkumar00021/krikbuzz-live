import { Router } from 'express';
import { checkDatabaseConnection } from '../config/prisma';
import { isDemoSimulatorRunning } from '../services/simulator.service';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

healthRouter.get('/ready', async (_req, res) => {
  const dbReady = await checkDatabaseConnection({ silent: true });
  const statusCode = dbReady ? 200 : 503;

  res.status(statusCode).json({
    status: dbReady ? 'ready' : 'not_ready',
    database: dbReady ? 'ok' : 'unavailable',
    simulatorRunning: dbReady ? isDemoSimulatorRunning() : false,
    uptimeSeconds: Math.floor(process.uptime()),
  });
});
