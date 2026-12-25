import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { checkDatabaseConnection, disconnectDatabase } from './config/prisma';
import { flushPendingCommentaryTasks } from './services/ai/commentary.service';
import { startDemoSimulator, stopDemoSimulator } from './services/simulator.service';
import { logger } from './utils/logger';
import { attachWebSocketServer, closeWebSocketServer } from './ws';

async function bootstrap(): Promise<void> {
  if (!env.hasExplicitJwtSecret && env.isDevelopment) {
    logger.warn('JWT_SECRET is not set; using an ephemeral runtime secret for development.');
  }

  const app = createApp();
  const server = http.createServer(app);
  const wss = attachWebSocketServer(server);

  const dbConnected = await checkDatabaseConnection();

  server.listen(env.port, () => {
    logger.info('Krikbuzz Live backend server started', {
      port: env.port,
      nodeEnv: env.nodeEnv,
      corsOrigins: env.corsOrigins,
    });
  });

  if (dbConnected) {
    await startDemoSimulator();
  } else {
    logger.warn('Demo simulator did not start because PostgreSQL is unavailable.');
  }

  const shutdown = (signal: string) => {
    logger.info('Shutdown signal received', { signal });

    stopDemoSimulator();

    void closeWebSocketServer(wss)
      .then(() => flushPendingCommentaryTasks())
      .then(() => {
        server.close(async (err) => {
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
