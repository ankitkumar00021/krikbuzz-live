import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load backend/.env first, then repository root .env without overwriting existing variables
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    DATABASE_URL: z
      .string()
      .trim()
      .refine(
        (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
        'DATABASE_URL must be a valid PostgreSQL connection string'
      )
      .optional(),
    JWT_SECRET: z.string().trim().optional(),
    JWT_EXPIRES_IN: z.string().trim().default('7d'),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(8).max(15).default(12),
    AI_PROVIDER: z.enum(['groq', 'gemini']).default('groq'),
    AI_API_KEY: z.string().trim().optional(),
    AI_MODEL: z.string().trim().optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.JWT_SECRET || data.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must be at least 32 characters in production',
        });
      }
      if (!data.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL is required in production',
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const formatted = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${formatted}`);
}

const rawEnv = parsed.data;

const resolvedJwtSecret =
  rawEnv.JWT_SECRET && rawEnv.JWT_SECRET.length > 0
    ? rawEnv.JWT_SECRET
    : crypto.randomBytes(32).toString('hex');

const corsOrigins = rawEnv.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

const defaultAiModel =
  rawEnv.AI_PROVIDER === 'gemini' ? 'gemini-2.0-flash' : 'llama-3.1-8b-instant';

export const env = {
  nodeEnv: rawEnv.NODE_ENV,
  isProduction: rawEnv.NODE_ENV === 'production',
  isDevelopment: rawEnv.NODE_ENV === 'development',
  isTest: rawEnv.NODE_ENV === 'test',
  port: rawEnv.PORT,
  logLevel: rawEnv.LOG_LEVEL,
  corsOrigins,
  databaseUrl: rawEnv.DATABASE_URL,
  jwtSecret: resolvedJwtSecret,
  hasExplicitJwtSecret: Boolean(rawEnv.JWT_SECRET),
  jwtExpiresIn: rawEnv.JWT_EXPIRES_IN,
  bcryptSaltRounds: rawEnv.BCRYPT_SALT_ROUNDS,
  ai: {
    provider: rawEnv.AI_PROVIDER,
    apiKey: rawEnv.AI_API_KEY && rawEnv.AI_API_KEY.length > 0 ? rawEnv.AI_API_KEY : undefined,
    model: rawEnv.AI_MODEL && rawEnv.AI_MODEL.length > 0 ? rawEnv.AI_MODEL : defaultAiModel,
    timeoutMs: rawEnv.AI_TIMEOUT_MS,
    maxRetries: rawEnv.AI_MAX_RETRIES,
  },
} as const;
