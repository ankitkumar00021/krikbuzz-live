import type { NextFunction, Request, Response } from 'express';
import { loginUser, signupUser } from '../services/auth.service';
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
