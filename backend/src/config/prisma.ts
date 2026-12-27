import { PrismaClient } from '@prisma/client';
import { env } from './env';
import { logger } from '../utils/logger';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: env.isDevelopment ? ['warn', 'error'] : ['error'],
  });

if (!env.isProduction) {
  globalForPrisma.prisma = prisma;
}

export async function checkDatabaseConnection(options?: { silent?: boolean }): Promise<boolean> {
  if (!env.databaseUrl) {
    if (!options?.silent) {
      logger.warn('DATABASE_URL is not configured; skipping PostgreSQL connection check.');
    }
    return false;
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    if (!options?.silent) {
      logger.info('PostgreSQL connection established.');
    }
    return true;
  } catch (error) {
    if (!options?.silent) {
      logger.warn('PostgreSQL connection unavailable.', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return false;
  }
}

export async function waitForDatabaseConnection(
  attempts = env.dbRetryAttempts,
  delayMs = env.dbRetryDelayMs
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const connected = await checkDatabaseConnection({ silent: attempt > 1 });
    if (connected) {
      if (attempt > 1) {
        logger.info('PostgreSQL connection established after retry.', { attempt });
      }
      return true;
    }

    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return false;
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
