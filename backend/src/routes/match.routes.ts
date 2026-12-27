import { UserRole } from '@prisma/client';
import { Router } from 'express';
import {
  handleGetMatchBalls,
  handleGetMatchById,
  handleListMatches,
  handleSimulateMatch,
} from '../controllers/match.controller';
import {
  handleAskMatch,
  handleGetMatchChat,
  handlePostMatchChat,
} from '../controllers/phase5.controller';
import {
  handleGetLeaderboard,
  handleListUserPredictions,
  handleSubmitPrediction,
} from '../controllers/prediction.controller';
import { authenticate, requireRole } from '../middleware/auth';
import { askRateLimiter, chatRateLimiter } from '../middleware/rateLimit';
import { validateRequest } from '../middleware/validate';
import {
  ballsQuerySchema,
  matchParamsSchema,
  simulateMatchSchema,
} from '../validators/match.validator';
import { askMatchSchema, createChatMessageSchema } from '../validators/phase5.validator';
import { createPredictionSchema } from '../validators/prediction.validator';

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
matchRouter.get(
  '/:id/predictions',
  authenticate,
  validateRequest({ params: matchParamsSchema }),
  handleListUserPredictions
);
matchRouter.post(
  '/:id/predictions',
  authenticate,
  requireRole(UserRole.FAN),
  validateRequest({ params: matchParamsSchema, body: createPredictionSchema }),
  handleSubmitPrediction
);
matchRouter.get(
  '/:id/leaderboard',
  validateRequest({ params: matchParamsSchema }),
  handleGetLeaderboard
);
matchRouter.post(
  '/:id/ask',
  askRateLimiter,
  validateRequest({ params: matchParamsSchema, body: askMatchSchema }),
  handleAskMatch
);
matchRouter.get(
  '/:id/chat',
  validateRequest({ params: matchParamsSchema }),
  handleGetMatchChat
);
matchRouter.post(
  '/:id/chat',
  authenticate,
  validateRequest({ params: matchParamsSchema, body: createChatMessageSchema }),
  chatRateLimiter,
  handlePostMatchChat
);
