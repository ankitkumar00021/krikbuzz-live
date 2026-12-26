import type { NextFunction, Request, Response } from 'express';
import { getUserProfile, loginUser, signupUser } from '../services/auth.service';
import { AppError } from '../utils/AppError';
import type { LoginInput, SignupInput } from '../validators/auth.validator';

export async function handleSignup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await signupUser(req.body as SignupInput);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleLogin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await loginUser(req.body as LoginInput);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleGetMe(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN');
    }
    const user = await getUserProfile(req.user.id);
    res.status(200).json({ user });
  } catch (error) {
    next(error);
  }
}
