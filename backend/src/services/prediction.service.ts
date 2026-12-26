import {
  MatchStatus,
  PredictionStatus,
  PredictionType,
  Prisma,
  type Prediction,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import type { CreatePredictionInput, OverRunBucket } from '../validators/prediction.validator';
import { DEMO_MATCH_ID, ensureDemoMatch, ensureMatchExists } from './match.service';
import {
  ADJACENT_PREDICTION_POINTS,
  EXACT_PREDICTION_POINTS,
} from './predictionScoring.service';
import { deriveMatchStats } from './scoring.service';

export interface SerializedPrediction {
  id: string;
  matchId: string;
  userId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: OverRunBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  pointsAwarded: number;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  totalPoints: number;
  scoredPredictions: number;
  exactPredictions: number;
  adjacentPredictions: number;
  incorrectPredictions: number;
}

export interface MatchLeaderboardResponse {
  matchId: string;
  cycle: number;
  leaderboard: LeaderboardEntry[];
}

function serializePrediction(prediction: Prediction): SerializedPrediction {
  return {
    id: prediction.id,
    matchId: prediction.matchId,
    userId: prediction.userId ?? '',
    cycle: prediction.cycle,
    innings: prediction.innings,
    over: prediction.targetOver,
    bucket: prediction.predictedValue as OverRunBucket,
    status: prediction.status,
    actualRuns: prediction.actualRuns,
    pointsAwarded: prediction.pointsAwarded,
    resolvedAt: prediction.resolvedAt,
    createdAt: prediction.createdAt,
  };
}

/**
 * Submit a pre-over run-bucket prediction using row-level locking on the parent Match
 * so predictions cannot race with the first ball of the target over.
 */
export async function submitOverPrediction(
  matchId: string,
  userId: string,
  input: CreatePredictionInput
): Promise<SerializedPrediction> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // Acquire the exact same row lock first as recordBallTransaction to prevent deadlocks and races.
      const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE
      `;
      if (lockedRows.length === 0) {
        throw new AppError(`Match "${matchId}" not found`, 404, 'MATCH_NOT_FOUND');
      }

      const match = await tx.match.findUnique({ where: { id: matchId } });
      if (!match) {
        throw new AppError(`Match "${matchId}" not found`, 404, 'MATCH_NOT_FOUND');
      }

      if (input.over >= match.maxOvers) {
        throw new AppError(
          `Over ${input.over} is out of range for this ${match.maxOvers}-over match`,
          400,
          'INVALID_OVER'
        );
      }

      const ballsInCycle = await tx.ball.findMany({
        where: { matchId, cycle: match.currentCycle },
        orderBy: { sequence: 'asc' },
      });

      const derived = deriveMatchStats(match, ballsInCycle);

      if (derived.status === MatchStatus.COMPLETED) {
        throw new AppError(
          'Cannot submit predictions for a completed match',
          409,
          'MATCH_ALREADY_COMPLETED'
        );
      }

      if (derived.status === MatchStatus.ABANDONED) {
        throw new AppError(
          'Cannot submit predictions for an abandoned match',
          409,
          'MATCH_ABANDONED'
        );
      }

      if (input.innings < derived.currentInnings) {
        throw new AppError(
          `Innings ${input.innings} has already completed`,
          409,
          'INNINGS_COMPLETED'
        );
      }

      const overHasStartedOrPassed = ballsInCycle.some(
        (ball) => ball.innings === input.innings && ball.overNumber >= input.over
      );
      const activeInningsLegalBalls =
        input.innings === 1 ? derived.innings1.legalBalls : derived.innings2.legalBalls;

      if (overHasStartedOrPassed || activeInningsLegalBalls > input.over * 6) {
        throw new AppError(
          `Over ${input.over} of innings ${input.innings} is locked because play has already started`,
          409,
          'OVER_LOCKED'
        );
      }

      const existing = await tx.prediction.findUnique({
        where: {
          matchId_cycle_userId_type_innings_targetOver: {
            matchId,
            cycle: match.currentCycle,
            userId,
            type: PredictionType.NEXT_OVER_RUNS,
            innings: input.innings,
            targetOver: input.over,
          },
        },
        select: { id: true },
      });

      if (existing) {
        throw new AppError(
          `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`,
          409,
          'DUPLICATE_PREDICTION'
        );
      }

      const created = await tx.prediction.create({
        data: {
          matchId,
          userId,
          cycle: match.currentCycle,
          innings: input.innings,
          type: PredictionType.NEXT_OVER_RUNS,
          predictedValue: input.bucket,
          targetOver: input.over,
          status: PredictionStatus.PENDING,
          pointsAwarded: 0,
        },
      });

      return serializePrediction(created);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError(
        `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`,
        409,
        'DUPLICATE_PREDICTION'
      );
    }
    throw error;
  }
}

/**
 * Compute deterministic match leaderboard from persisted scored predictions.
 * Sort order: totalPoints DESC, exactPredictions DESC, adjacentPredictions DESC, displayName ASC, userId ASC.
 */
export async function getMatchLeaderboard(matchId: string): Promise<MatchLeaderboardResponse> {
  await ensureMatchExists(matchId);

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentCycle: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404, 'MATCH_NOT_FOUND');
  }

  const scoredPredictions = await prisma.prediction.findMany({
    where: {
      matchId,
      cycle: match.currentCycle,
      type: PredictionType.NEXT_OVER_RUNS,
      status: PredictionStatus.SCORED,
      userId: { not: null },
    },
    select: {
      userId: true,
      pointsAwarded: true,
      user: {
        select: {
          id: true,
          displayName: true,
          username: true,
        },
      },
    },
  });

  const aggregates = new Map<string, Omit<LeaderboardEntry, 'rank'>>();

  for (const pred of scoredPredictions) {
    if (!pred.userId || !pred.user) {
      continue;
    }

    const existing = aggregates.get(pred.userId) ?? {
      userId: pred.user.id,
      displayName: pred.user.displayName ?? pred.user.username,
      totalPoints: 0,
      scoredPredictions: 0,
      exactPredictions: 0,
      adjacentPredictions: 0,
      incorrectPredictions: 0,
    };

    existing.totalPoints += pred.pointsAwarded;
    existing.scoredPredictions += 1;

    if (pred.pointsAwarded === EXACT_PREDICTION_POINTS) {
      existing.exactPredictions += 1;
    } else if (pred.pointsAwarded === ADJACENT_PREDICTION_POINTS) {
      existing.adjacentPredictions += 1;
    } else {
      existing.incorrectPredictions += 1;
    }

    aggregates.set(pred.userId, existing);
  }

  const sorted = [...aggregates.values()].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) {
      return b.totalPoints - a.totalPoints;
    }
    if (b.exactPredictions !== a.exactPredictions) {
      return b.exactPredictions - a.exactPredictions;
    }
    if (b.adjacentPredictions !== a.adjacentPredictions) {
      return b.adjacentPredictions - a.adjacentPredictions;
    }
    const nameDiff = a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' });
    if (nameDiff !== 0) {
      return nameDiff;
    }
    return a.userId.localeCompare(b.userId);
  });

  const leaderboard: LeaderboardEntry[] = sorted.map((entry, index) => ({
    rank: index + 1,
    ...entry,
  }));

  return {
    matchId,
    cycle: match.currentCycle,
    leaderboard,
  };
}

/**
 * List the authenticated user's persisted predictions for the current match cycle.
 */
export async function getUserMatchPredictions(
  matchId: string,
  userId: string
): Promise<{ matchId: string; cycle: number; predictions: SerializedPrediction[] }> {
  await ensureMatchExists(matchId);

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentCycle: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404, 'MATCH_NOT_FOUND');
  }

  const rows = await prisma.prediction.findMany({
    where: {
      matchId,
      cycle: match.currentCycle,
      userId,
      type: PredictionType.NEXT_OVER_RUNS,
    },
    orderBy: [{ innings: 'asc' }, { targetOver: 'asc' }, { createdAt: 'asc' }],
  });

  return {
    matchId,
    cycle: match.currentCycle,
    predictions: rows.map(serializePrediction),
  };
}
