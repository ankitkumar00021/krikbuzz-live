import {
  MatchStatus,
  PredictionStatus,
  PredictionType,
  type Ball,
  type Prisma,
} from '@prisma/client';
import type { OverRunBucket } from '../validators/prediction.validator';
import type { DerivedMatchStats } from './scoring.service';

export const EXACT_PREDICTION_POINTS = 10;
export const ADJACENT_PREDICTION_POINTS = 3;
export const INCORRECT_PREDICTION_POINTS = 0;

const ADJACENT_BUCKETS: Record<OverRunBucket, ReadonlyArray<OverRunBucket>> = {
  '0-5': ['6-10'],
  '6-10': ['0-5', '11+'],
  '11+': ['6-10'],
};

export type PredictionScoringOutcome = 'EXACT' | 'ADJACENT' | 'INCORRECT';

export type OverResolution =
  | { status: 'PENDING' }
  | { status: 'SCORED'; actualRuns: number }
  | { status: 'VOID'; actualRuns: null };

/**
 * Map total runs in a completed over to its run bucket.
 */
export function resolveActualBucket(runs: number): OverRunBucket {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Compute awarded points and outcome tier for a predicted bucket against actual over runs.
 */
export function scorePredictionBucket(
  predicted: OverRunBucket,
  actualRuns: number
): { pointsAwarded: number; outcome: PredictionScoringOutcome } {
  const actualBucket = resolveActualBucket(actualRuns);
  if (predicted === actualBucket) {
    return { pointsAwarded: EXACT_PREDICTION_POINTS, outcome: 'EXACT' };
  }
  if (ADJACENT_BUCKETS[predicted].includes(actualBucket)) {
    return { pointsAwarded: ADJACENT_PREDICTION_POINTS, outcome: 'ADJACENT' };
  }
  return { pointsAwarded: INCORRECT_PREDICTION_POINTS, outcome: 'INCORRECT' };
}

/**
 * Determine whether a target over has completed, been voided by an early innings end, or remains active.
 */
export function evaluateOverResolution(
  inningsBalls: ReadonlyArray<Pick<Ball, 'overNumber' | 'isLegal' | 'runsScored' | 'extras'>>,
  targetOver: number,
  inningsEnded: boolean
): OverResolution {
  const overBalls = inningsBalls.filter((ball) => ball.overNumber === targetOver);
  const legalBallsInOver = overBalls.filter((ball) => ball.isLegal).length;

  if (legalBallsInOver >= 6) {
    const actualRuns = overBalls.reduce((sum, ball) => sum + ball.runsScored + ball.extras, 0);
    return { status: 'SCORED', actualRuns };
  }

  if (inningsEnded) {
    return { status: 'VOID', actualRuns: null };
  }

  return { status: 'PENDING' };
}

/**
 * Score or void any pending predictions within the active ball-persistence transaction.
 * Conditional status=PENDING updates prevent double-scoring.
 */
export async function resolvePredictionsInTransaction(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycle: number,
  derivedAfter: DerivedMatchStats,
  ballsInCycle: ReadonlyArray<Ball>
): Promise<void> {
  const pendingPredictions = await tx.prediction.findMany({
    where: {
      matchId,
      cycle,
      type: PredictionType.NEXT_OVER_RUNS,
      status: PredictionStatus.PENDING,
    },
  });

  if (pendingPredictions.length === 0) {
    return;
  }

  const innings1Balls = ballsInCycle.filter((ball) => ball.innings === 1);
  const innings2Balls = ballsInCycle.filter((ball) => ball.innings === 2);

  const innings1Ended =
    derivedAfter.currentInnings > 1 ||
    derivedAfter.status === MatchStatus.INNINGS_BREAK ||
    derivedAfter.status === MatchStatus.COMPLETED ||
    derivedAfter.status === MatchStatus.ABANDONED;

  const innings2Ended =
    derivedAfter.status === MatchStatus.COMPLETED || derivedAfter.status === MatchStatus.ABANDONED;

  const now = new Date();

  for (const prediction of pendingPredictions) {
    const inningsBalls = prediction.innings === 1 ? innings1Balls : innings2Balls;
    const inningsEnded = prediction.innings === 1 ? innings1Ended : innings2Ended;

    const resolution = evaluateOverResolution(inningsBalls, prediction.targetOver, inningsEnded);
    if (resolution.status === 'PENDING') {
      continue;
    }

    if (resolution.status === 'VOID') {
      await tx.prediction.updateMany({
        where: {
          id: prediction.id,
          status: PredictionStatus.PENDING,
        },
        data: {
          status: PredictionStatus.VOID,
          actualRuns: null,
          pointsAwarded: 0,
          resolvedAt: now,
        },
      });
      continue;
    }

    const { pointsAwarded } = scorePredictionBucket(
      prediction.predictedValue as OverRunBucket,
      resolution.actualRuns
    );

    await tx.prediction.updateMany({
      where: {
        id: prediction.id,
        status: PredictionStatus.PENDING,
      },
      data: {
        status: PredictionStatus.SCORED,
        actualRuns: resolution.actualRuns,
        pointsAwarded,
        resolvedAt: now,
      },
    });
  }
}

/**
 * Void any leftover pending predictions when a completed match rolls over to a new cycle.
 */
export async function voidCyclePredictionsInTransaction(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycle: number
): Promise<void> {
  await tx.prediction.updateMany({
    where: {
      matchId,
      cycle,
      status: PredictionStatus.PENDING,
    },
    data: {
      status: PredictionStatus.VOID,
      actualRuns: null,
      pointsAwarded: 0,
      resolvedAt: new Date(),
    },
  });
}
