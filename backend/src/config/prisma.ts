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

export async function checkDatabaseConnection(): Promise<boolean> {
  if (!env.databaseUrl) {
    logger.warn('DATABASE_URL is not configured; skipping PostgreSQL connection check.');
    return false;
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    logger.info('PostgreSQL connection established.');
    return true;
  } catch (error) {
    logger.warn('PostgreSQL connection unavailable.', {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
