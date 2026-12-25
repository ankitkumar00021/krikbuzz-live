import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/AppError';

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  nowFn?: () => number;
}

/**
 * Create an in-memory sliding-window per-user rate limiter middleware.
 */
export function createUserRateLimiter(options: RateLimiterOptions) {
  const timestampsByUser = new Map<string, number[]>();
  const nowFn = options.nowFn ?? (() => Date.now());

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN'));
      return;
    }

    const now = nowFn();
    const cutoff = now - options.windowMs;
    const userId = req.user.id;

    const existing = timestampsByUser.get(userId) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= options.maxRequests) {
      const oldestInWindow = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestInWindow + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      timestampsByUser.set(userId, recent);
      next(
        new AppError(
          `Rate limit exceeded: maximum ${options.maxRequests} messages per ${Math.floor(options.windowMs / 1000)} seconds`,
          429,
          'RATE_LIMIT_EXCEEDED'
        )
      );
      return;
    }

    recent.push(now);
    timestampsByUser.set(userId, recent);
    next();
  };

  return Object.assign(middleware, {
    reset(): void {
      timestampsByUser.clear();
    },
  });
}

export const chatRateLimiter = createUserRateLimiter({
  maxRequests: 5,
  windowMs: 10_000,
});
