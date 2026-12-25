import type { NextFunction, Request, Response } from 'express';
import { getMatchBallsSince, getMatchById, listMatches } from '../services/match.service';
import { simulateDeliveriesForMatch } from '../services/simulator.service';
import type { SimulateMatchInput } from '../validators/match.validator';

export async function handleListMatches(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const matches = await listMatches();
    res.status(200).json({ matches });
  } catch (error) {
    next(error);
  }
}

export async function handleGetMatchById(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = req.params.id ?? '';
    const match = await getMatchById(id);
    res.status(200).json({ match });
  } catch (error) {
    next(error);
  }
}

export async function handleGetMatchBalls(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = req.params.id ?? '';
    const since = Number(req.query.since ?? 0);
    const balls = await getMatchBallsSince(id, since);
    res.status(200).json({
      matchId: id,
      since,
      balls,
    });
  } catch (error) {
    next(error);
  }
}

export async function handleSimulateMatch(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = req.params.id ?? '';
    const result = await simulateDeliveriesForMatch(id, req.body as SimulateMatchInput);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}
