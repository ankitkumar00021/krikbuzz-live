import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import type { LoginInput, SignupInput } from '../validators/auth.validator';

export interface PublicUser {
  id: string;
  email: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  createdAt: Date;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

const jwtPayloadSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  role: z.nativeEnum(UserRole),
});

export type JwtPayload = z.infer<typeof jwtPayloadSchema>;

/**
 * Strip sensitive credential fields before returning a user payload to clients.
 */
export function toPublicUser(user: {
  id: string;
  email: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  createdAt: Date;
}): PublicUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
  };
}

/**
 * Sign a JWT token for an authenticated user.
 */
export function signAuthToken(user: { id: string; email: string; role: UserRole }): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
    },
    env.jwtSecret,
    {
      algorithm: 'HS256',
      expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
    }
  );
}

/**
 * Verify and validate a bearer JWT token.
 */
export function verifyAuthToken(token: string): JwtPayload {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new AppError('Invalid or expired authentication token', 401, 'INVALID_AUTH_TOKEN');
  }

  const parsed = jwtPayloadSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new AppError('Malformed authentication token payload', 401, 'INVALID_AUTH_TOKEN');
  }

  return parsed.data;
}

async function resolveUniqueUsername(email: string, requestedUsername?: string): Promise<string> {
  if (requestedUsername) {
    const existingUsername = await prisma.user.findUnique({
      where: { username: requestedUsername },
      select: { id: true },
    });
    if (existingUsername) {
      throw new AppError('Username is already taken', 409, 'USERNAME_ALREADY_EXISTS');
    }
    return requestedUsername;
  }

  const localPart = email.split('@')[0] ?? 'fan';
  const sanitizedBase = localPart.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'fan';

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `${sanitizedBase}_${crypto.randomBytes(3).toString('hex')}`;
    const existing = await prisma.user.findUnique({
      where: { username: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }

  return `fan_${crypto.randomBytes(6).toString('hex')}`;
}

/**
 * Register a new FAN account. Rejects any attempt to self-assign a privileged role.
 */
export async function signupUser(input: SignupInput): Promise<AuthResponse> {
  if (input.role !== undefined && input.role !== UserRole.FAN) {
    throw new AppError(
      'Privilege escalation is forbidden: public signup only supports FAN role',
      403,
      'FORBIDDEN_ROLE_ASSIGNMENT'
    );
  }

  const existingEmail = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existingEmail) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_ALREADY_EXISTS');
  }

  const username = await resolveUniqueUsername(input.email, input.username);
  const passwordHash = await bcrypt.hash(input.password, env.bcryptSaltRounds);
  const displayName = input.displayName ?? input.name ?? null;

  const user = await prisma.user.create({
    data: {
      email: input.email,
      username,
      passwordHash,
      displayName,
      role: UserRole.FAN,
    },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      role: true,
      createdAt: true,
    },
  });

  const token = signAuthToken(user);
  return { token, user: toPublicUser(user) };
}

/**
 * Authenticate an existing user by email and password.
 */
export async function loginUser(input: LoginInput): Promise<AuthResponse> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      passwordHash: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordValid) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    throw new AppError('User account is disabled', 403, 'ACCOUNT_DISABLED');
  }

  const token = signAuthToken(user);
  return { token, user: toPublicUser(user) };
}

/**
 * Retrieve the public profile for an authenticated user.
 */
export async function getUserProfile(userId: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      role: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  return toPublicUser(user);
}
