import { UserRole } from '@prisma/client';
import { Router } from 'express';
import {
  handleGetMatchBalls,
  handleGetMatchById,
  handleListMatches,
  handleSimulateMatch,
} from '../controllers/match.controller';
import { authenticate, requireRole } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import {
  ballsQuerySchema,
  matchParamsSchema,
  simulateMatchSchema,
} from '../validators/match.validator';

export const matchRouter = Router();

matchRouter.get('/', handleListMatches);
matchRouter.get('/:id', validateRequest({ params: matchParamsSchema }), handleGetMatchById);
matchRouter.get(
  '/:id/balls',
  validateRequest({ params: matchParamsSchema, query: ballsQuerySchema }),
  handleGetMatchBalls
);
matchRouter.post(
  '/:id/simulate',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateRequest({ params: matchParamsSchema, body: simulateMatchSchema }),
  handleSimulateMatch
);
