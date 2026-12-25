import type { UserRole } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { verifyAuthToken } from '../services/auth.service';
import { AppError } from '../utils/AppError';

/**
 * Verify JWT Bearer token and hydrate req.user from authoritative server-side database state.
 */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN');
    }

    const payload = verifyAuthToken(token);

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        role: true,
        isActive: true,
      },
    });

    if (!user) {
      throw new AppError('Authenticated user no longer exists', 401, 'USER_NOT_FOUND');
    }

    if (!user.isActive) {
      throw new AppError('User account is disabled', 403, 'ACCOUNT_DISABLED');
    }

    req.user = {
      id: user.id,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
    };

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Restrict route access to one or more server-verified user roles.
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError('Insufficient permissions for this action', 403, 'FORBIDDEN'));
      return;
    }

    next();
  };
}
