import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load backend/.env first, then repository root .env without overwriting existing variables
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const PLACEHOLDER_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /change[_-]?me/i,
  /replace[_-]?me/i,
  /example/i,
  /your[_-]?secret/i,
  /dev[_-]?secret/i,
];

function looksLikePlaceholderSecret(value: string): boolean {
  if (PLACEHOLDER_SECRET_PATTERNS.some((pattern) => pattern.test(value))) {
    return true;
  }
  return new Set(value).size < 6;
}

function parseTrustProxy(raw: string | undefined, isProduction: boolean): boolean | number {
  const normalized = (raw ?? (isProduction ? '1' : 'false')).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false' || normalized === '') return false;
  const hops = Number(normalized);
  if (Number.isInteger(hops) && hops >= 0 && hops <= 10) {
    return hops;
  }
  throw new Error('TRUST_PROXY must be "true", "false", or an integer between 0 and 10');
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    CORS_ORIGIN: z.string().max(2048).optional(),
    TRUST_PROXY: z.string().max(32).optional(),
    DATABASE_URL: z
      .string()
      .trim()
      .max(2048)
      .refine(
        (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
        'DATABASE_URL must be a valid PostgreSQL connection string'
      )
      .optional(),
    DB_RETRY_ATTEMPTS: z.coerce.number().int().min(1).max(30).default(5),
    DB_RETRY_DELAY_MS: z.coerce.number().int().min(200).max(10000).default(2000),
    JWT_SECRET: z.string().trim().max(512).optional(),
    JWT_EXPIRES_IN: z.string().trim().max(32).default('7d'),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(8).max(15).default(12),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(1000).default(60),
    ASK_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(1000).default(40),
    WS_MAX_CONNECTIONS: z.coerce.number().int().min(10).max(10000).default(1000),
    WS_MAX_CONNECTIONS_PER_IP: z.coerce.number().int().min(5).max(5000).default(200),
    AI_PROVIDER: z.enum(['groq', 'gemini']).default('groq'),
    AI_API_KEY: z.string().trim().optional(),
    AI_MODEL: z.string().trim().optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  })
  .superRefine((data, ctx) => {
    const originsRaw = data.CORS_ORIGIN ?? (data.NODE_ENV === 'production' ? '' : 'http://localhost:5173');
    const origins = originsRaw
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);

    if (origins.includes('*')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message: 'CORS_ORIGIN cannot contain wildcard "*" when credentials are enabled',
      });
    }

    for (const origin of origins) {
      let valid = false;
      try {
        const parsedOrigin = new URL(origin);
        valid = parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:';
      } catch {
        valid = false;
      }
      if (!valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: `CORS_ORIGIN entry "${origin}" must be a valid http(s) origin URL`,
        });
      }
    }

    if (data.NODE_ENV === 'production') {
      if (!data.JWT_SECRET || data.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must be at least 32 characters in production',
        });
      } else if (looksLikePlaceholderSecret(data.JWT_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must not use a template placeholder or low-entropy string in production',
        });
      }

      if (!data.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL is required in production',
        });
      } else if (/CHANGE_ME/i.test(data.DATABASE_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL must not contain placeholder credentials in production',
        });
      }

      if (origins.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: 'CORS_ORIGIN must explicitly list allowed origin(s) in production',
        });
      }
    }
  });

export function parseEnvConfig(source: NodeJS.ProcessEnv) {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  const rawEnv = parsed.data;
  const isProduction = rawEnv.NODE_ENV === 'production';

  const resolvedJwtSecret =
    rawEnv.JWT_SECRET && rawEnv.JWT_SECRET.length > 0
      ? rawEnv.JWT_SECRET
      : crypto.randomBytes(32).toString('hex');

  const corsOrigins = (rawEnv.CORS_ORIGIN ?? (isProduction ? '' : 'http://localhost:5173'))
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  const defaultAiModel =
    rawEnv.AI_PROVIDER === 'gemini' ? 'gemini-2.0-flash' : 'llama-3.1-8b-instant';

  return {
    nodeEnv: rawEnv.NODE_ENV,
    isProduction,
    isDevelopment: rawEnv.NODE_ENV === 'development',
    isTest: rawEnv.NODE_ENV === 'test',
    port: rawEnv.PORT,
    logLevel: rawEnv.LOG_LEVEL,
    corsOrigins,
    trustProxy: parseTrustProxy(rawEnv.TRUST_PROXY, isProduction),
    databaseUrl: rawEnv.DATABASE_URL,
    dbRetryAttempts: rawEnv.DB_RETRY_ATTEMPTS,
    dbRetryDelayMs: rawEnv.DB_RETRY_DELAY_MS,
    jwtSecret: resolvedJwtSecret,
    hasExplicitJwtSecret: Boolean(rawEnv.JWT_SECRET),
    jwtExpiresIn: rawEnv.JWT_EXPIRES_IN,
    bcryptSaltRounds: rawEnv.BCRYPT_SALT_ROUNDS,
    rateLimits: {
      authMaxPerMinute: rawEnv.AUTH_RATE_LIMIT_MAX,
      askMaxPerMinute: rawEnv.ASK_RATE_LIMIT_MAX,
    },
    ws: {
      maxConnections: rawEnv.WS_MAX_CONNECTIONS,
      maxConnectionsPerIp: rawEnv.WS_MAX_CONNECTIONS_PER_IP,
    },
    ai: {
      provider: rawEnv.AI_PROVIDER,
      apiKey: rawEnv.AI_API_KEY && rawEnv.AI_API_KEY.length > 0 ? rawEnv.AI_API_KEY : undefined,
      model: rawEnv.AI_MODEL && rawEnv.AI_MODEL.length > 0 ? rawEnv.AI_MODEL : defaultAiModel,
      timeoutMs: rawEnv.AI_TIMEOUT_MS,
      maxRetries: rawEnv.AI_MAX_RETRIES,
    },
  } as const;
}

export const env = parseEnvConfig(process.env);
