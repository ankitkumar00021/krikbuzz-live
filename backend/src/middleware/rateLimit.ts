import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  nowFn?: () => number;
  keyFn?: (req: Request) => string | undefined;
  message?: string;
}

const PRUNE_INTERVAL_OPERATIONS = 200;

/**
 * Create a bounded in-memory sliding-window rate limiter middleware.
 */
export function createSlidingWindowRateLimiter(options: RateLimiterOptions) {
  const timestampsByKey = new Map<string, number[]>();
  const nowFn = options.nowFn ?? (() => Date.now());
  let opsSincePrune = 0;

  const pruneExpired = (cutoff: number): void => {
    for (const [key, timestamps] of timestampsByKey.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        timestampsByKey.delete(key);
      } else if (fresh.length !== timestamps.length) {
        timestampsByKey.set(key, fresh);
      }
    }
  };

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const key = options.keyFn ? options.keyFn(req) : req.user?.id;
    if (!key) {
      next(new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN'));
      return;
    }

    const now = nowFn();
    const cutoff = now - options.windowMs;

    opsSincePrune += 1;
    if (opsSincePrune >= PRUNE_INTERVAL_OPERATIONS) {
      opsSincePrune = 0;
      pruneExpired(cutoff);
    }

    const existing = timestampsByKey.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= options.maxRequests) {
      const oldestInWindow = recent[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestInWindow + options.windowMs - now) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      timestampsByKey.set(key, recent);
      next(
        new AppError(
          options.message ??
            `Rate limit exceeded: maximum ${options.maxRequests} requests per ${Math.floor(options.windowMs / 1000)} seconds`,
          429,
          'RATE_LIMIT_EXCEEDED'
        )
      );
      return;
    }

    recent.push(now);
    timestampsByKey.set(key, recent);
    next();
  };

  return Object.assign(middleware, {
    reset(): void {
      timestampsByKey.clear();
      opsSincePrune = 0;
    },
  });
}

export function createUserRateLimiter(options: RateLimiterOptions) {
  return createSlidingWindowRateLimiter({
    ...options,
    keyFn: (req) => req.user?.id,
    message:
      options.message ??
      `Rate limit exceeded: maximum ${options.maxRequests} messages per ${Math.floor(options.windowMs / 1000)} seconds`,
  });
}

function getClientIpKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export const chatRateLimiter = createUserRateLimiter({
  maxRequests: 5,
  windowMs: 10_000,
});

export const authRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: env.rateLimits.authMaxPerMinute,
  windowMs: 60_000,
  keyFn: getClientIpKey,
  message: 'Too many authentication attempts. Please wait a minute before trying again.',
});

export const askRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: env.rateLimits.askMaxPerMinute,
  windowMs: 60_000,
  keyFn: getClientIpKey,
  message: 'Too many Ask the Match requests. Please slow down and try again shortly.',
});
