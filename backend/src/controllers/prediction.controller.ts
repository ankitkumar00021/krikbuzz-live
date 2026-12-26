import type { NextFunction, Request, Response } from 'express';
import {
  getMatchLeaderboard,
  getUserMatchPredictions,
  submitOverPrediction,
} from '../services/prediction.service';
import { AppError } from '../utils/AppError';
import type { CreatePredictionInput } from '../validators/prediction.validator';

export async function handleSubmitPrediction(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN');
    }

    const matchId = req.params.id ?? '';
    const prediction = await submitOverPrediction(
      matchId,
      req.user.id,
      req.body as CreatePredictionInput
    );
    res.status(201).json({ prediction });
  } catch (error) {
    next(error);
  }
}

export async function handleListUserPredictions(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN');
    }

    const matchId = req.params.id ?? '';
    const result = await getUserMatchPredictions(matchId, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleGetLeaderboard(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const matchId = req.params.id ?? '';
    const result = await getMatchLeaderboard(matchId);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
