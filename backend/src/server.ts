import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import {
  checkDatabaseConnection,
  disconnectDatabase,
  waitForDatabaseConnection,
} from './config/prisma';
import { flushPendingCommentaryTasks } from './services/ai/commentary.service';
import {
  isDemoSimulatorRunning,
  startDemoSimulator,
  stopDemoSimulator,
} from './services/simulator.service';
import { logger } from './utils/logger';
import { attachWebSocketServer, closeWebSocketServer } from './ws';

const SHUTDOWN_FORCE_EXIT_MS = 10_000;

async function bootstrap(): Promise<void> {
  if (!env.hasExplicitJwtSecret && env.isDevelopment) {
    logger.warn('JWT_SECRET is not set; using an ephemeral runtime secret for development.');
  }

  const app = createApp();
  const server = http.createServer(app);
  // Keep alive slightly longer than typical Nginx 60s upstream timeout to avoid 502 race
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const wss = attachWebSocketServer(server, {
    maxConnections: env.ws.maxConnections,
    maxConnectionsPerIp: env.ws.maxConnectionsPerIp,
  });

  const dbConnected = await waitForDatabaseConnection();

  server.listen(env.port, '0.0.0.0', () => {
    logger.info('Krikbuzz Live backend server started', {
      host: '0.0.0.0',
      port: env.port,
      nodeEnv: env.nodeEnv,
      corsOrigins: env.corsOrigins,
      trustProxy: env.trustProxy,
    });
  });

  let recoveryTimer: NodeJS.Timeout | null = null;

  if (dbConnected) {
    await startDemoSimulator();
  } else {
    logger.warn('Demo simulator waiting for PostgreSQL connectivity...');
    recoveryTimer = setInterval(() => {
      if (isDemoSimulatorRunning()) {
        if (recoveryTimer) {
          clearInterval(recoveryTimer);
          recoveryTimer = null;
        }
        return;
      }

      void checkDatabaseConnection({ silent: true }).then((ok) => {
        if (ok && !isDemoSimulatorRunning()) {
          void startDemoSimulator().then(() => {
            if (recoveryTimer) {
              clearInterval(recoveryTimer);
              recoveryTimer = null;
            }
          });
        }
      });
    }, env.dbRetryDelayMs);
    recoveryTimer.unref?.();
  }

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutdown signal received', { signal });

    if (recoveryTimer) {
      clearInterval(recoveryTimer);
      recoveryTimer = null;
    }

    stopDemoSimulator();

    const forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing process exit');
      process.exit(1);
    }, SHUTDOWN_FORCE_EXIT_MS);
    forceTimer.unref?.();

    void closeWebSocketServer(wss)
      .then(() => flushPendingCommentaryTasks())
      .then(() => {
        server.close(async (err) => {
          clearTimeout(forceTimer);
          if (err) {
            logger.error('Error closing HTTP server', { error: err.message });
            process.exit(1);
          }

          await disconnectDatabase();
          logger.info('Graceful shutdown completed');
          process.exit(0);
        });
      });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((error) => {
  logger.error('Failed to bootstrap backend server', {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
