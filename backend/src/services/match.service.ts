import { MatchFormat, MatchStatus, Prisma, type Ball, type Match } from '@prisma/client';
import { prisma } from '../config/prisma';
import { matchEventBus } from '../events/matchEventBus';
import { AppError } from '../utils/AppError';
import { enqueueBallCommentary } from './ai/commentary.service';
import {
  resolvePredictionsInTransaction,
  voidCyclePredictionsInTransaction,
} from './predictionScoring.service';
import {
  computeNextDeliveryState,
  deriveMatchStats,
  type DeliveryInput,
  type DerivedMatchStats,
  type MatchSeedInfo,
} from './scoring.service';

export const DEMO_MATCH_ID = 'demo';

export interface SerializedBall {
  id: string;
  matchId: string;
  seq: number;
  sequence: number;
  cycle: number;
  innings: number;
  overNumber: number;
  ballNumber: number;
  overLabel: string;
  batsmanName: string;
  nonStrikerName: string | null;
  bowlerName: string;
  runsScored: number;
  extras: number;
  totalRunsOnBall: number;
  extraType: Ball['extraType'];
  isLegalDelivery: boolean;
  isBoundary: boolean;
  isSix: boolean;
  isWicket: boolean;
  wicketType: Ball['wicketType'];
  dismissedPlayer: string | null;
  commentary: string | null;
  totalRuns: number;
  totalWickets: number;
  createdAt: Date;
}

export interface SerializedMatch {
  id: string;
  externalId: string | null;
  title: string;
  seriesName: string | null;
  format: MatchFormat;
  status: MatchStatus;
  venue: string | null;
  scheduledAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
  maxOvers: number;
  currentInnings: 1 | 2;
  currentCycle: number;
  nextSequence: number;
  battingTeam: string;
  targetRuns: number | null;
  winnerTeam: string | null;
  resultSummary: string | null;
  totalBalls: number;
  teamA: {
    name: string;
    shortName: string;
    score: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: DerivedMatchStats['innings1']['extras'];
  };
  teamB: {
    name: string;
    shortName: string;
    score: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: DerivedMatchStats['innings2']['extras'];
  };
  createdAt: Date;
  updatedAt: Date;
}

export type DeliveryInputFactory =
  | DeliveryInput
  | ((derived: DerivedMatchStats, match: MatchSeedInfo) => DeliveryInput);

/**
 * Format a persisted Ball record into the public API response shape.
 */
export function serializeBall(ball: Ball): SerializedBall {
  return {
    id: ball.id,
    matchId: ball.matchId,
    seq: ball.sequence,
    sequence: ball.sequence,
    cycle: ball.cycle,
    innings: ball.innings,
    overNumber: ball.overNumber,
    ballNumber: ball.ballNumber,
    overLabel: `${ball.overNumber}.${ball.ballNumber}`,
    batsmanName: ball.batsmanName,
    nonStrikerName: ball.nonStrikerName,
    bowlerName: ball.bowlerName,
    runsScored: ball.runsScored,
    extras: ball.extras,
    totalRunsOnBall: ball.runsScored + ball.extras,
    extraType: ball.extraType,
    isLegalDelivery: ball.isLegal,
    isBoundary: ball.isBoundary,
    isSix: ball.isSix,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    commentary: ball.commentary,
    totalRuns: ball.totalRuns,
    totalWickets: ball.totalWickets,
    createdAt: ball.createdAt,
  };
}

/**
 * Format a Match together with statistics derived strictly from persisted deliveries.
 */
export function serializeMatch(match: Match, derived: DerivedMatchStats): SerializedMatch {
  return {
    id: match.id,
    externalId: match.externalId,
    title: match.title,
    seriesName: match.seriesName,
    format: match.format,
    status: derived.status,
    venue: match.venue,
    scheduledAt: match.scheduledAt,
    startedAt: match.startedAt,
    endedAt: match.endedAt,
    maxOvers: derived.maxOvers,
    currentInnings: derived.currentInnings,
    currentCycle: match.currentCycle,
    nextSequence: match.nextSequence,
    battingTeam: derived.battingTeam,
    targetRuns: derived.targetRuns,
    winnerTeam: derived.winnerTeam,
    resultSummary: derived.resultSummary,
    totalBalls: derived.totalBalls,
    teamA: {
      name: match.teamAName,
      shortName: match.teamAShort,
      score: derived.innings1.runs,
      wickets: derived.innings1.wickets,
      legalBalls: derived.innings1.legalBalls,
      overs: derived.innings1.overs,
      runRate: derived.innings1.runRate,
      extras: derived.innings1.extras,
    },
    teamB: {
      name: match.teamBName,
      shortName: match.teamBShort,
      score: derived.innings2.runs,
      wickets: derived.innings2.wickets,
      legalBalls: derived.innings2.legalBalls,
      overs: derived.innings2.overs,
      runRate: derived.innings2.runRate,
      extras: derived.innings2.extras,
    },
    createdAt: match.createdAt,
    updatedAt: match.updatedAt,
  };
}

/**
 * Ensure the mandatory 'demo' match exists in PostgreSQL without overwriting active progress.
 */
export async function ensureDemoMatch(): Promise<Match> {
  const existing = await prisma.match.findUnique({ where: { id: DEMO_MATCH_ID } });
  if (existing) {
    return existing;
  }

  return prisma.match.upsert({
    where: { id: DEMO_MATCH_ID },
    update: {},
    create: {
      id: DEMO_MATCH_ID,
      externalId: 'krikbuzz-demo-t20',
      title: 'India AI Premier T20 — Demo Match',
      seriesName: 'Krikbuzz Live Demo Series',
      format: MatchFormat.T20,
      status: MatchStatus.LIVE,
      teamAName: 'Mumbai Mavericks (Demo)',
      teamAShort: 'MMV',
      teamBName: 'Bengaluru Blazers (Demo)',
      teamBShort: 'BBL',
      venue: 'M. Chinnaswamy Demo Stadium',
      scheduledAt: new Date(),
      startedAt: new Date(),
      maxOvers: 20,
      currentInnings: 1,
      battingTeam: 'MMV',
    },
  });
}

/**
 * List all matches with statistics derived strictly from persisted delivery records.
 */
export async function listMatches(): Promise<SerializedMatch[]> {
  await ensureDemoMatch();

  const matches = await prisma.match.findMany({
    orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
  });

  if (matches.length === 0) {
    return [];
  }

  const allBalls = await prisma.ball.findMany({
    where: {
      matchId: { in: matches.map((m) => m.id) },
    },
    orderBy: { sequence: 'asc' },
  });

  const ballsByMatchAndCycle = new Map<string, Ball[]>();
  for (const ball of allBalls) {
    const key = `${ball.matchId}:${ball.cycle}`;
    const bucket = ballsByMatchAndCycle.get(key);
    if (bucket) {
      bucket.push(ball);
    } else {
      ballsByMatchAndCycle.set(key, [ball]);
    }
  }

  return matches.map((match) => {
    const cycleBalls = ballsByMatchAndCycle.get(`${match.id}:${match.currentCycle}`) ?? [];
    const derived = deriveMatchStats(match, cycleBalls);
    return serializeMatch(match, derived);
  });
}

/**
 * Retrieve a single match with statistics derived from persisted delivery records.
 */
export async function getMatchById(matchId: string): Promise<SerializedMatch> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404, 'MATCH_NOT_FOUND');
  }

  const cycleBalls = await prisma.ball.findMany({
    where: { matchId: match.id, cycle: match.currentCycle },
    orderBy: { sequence: 'asc' },
  });

  const derived = deriveMatchStats(match, cycleBalls);
  return serializeMatch(match, derived);
}

/**
 * Verify a match exists (creating the mandatory demo match if requested) or throw 404.
 */
export async function ensureMatchExists(matchId: string): Promise<void> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
    return;
  }

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404, 'MATCH_NOT_FOUND');
  }
}

/**
 * Return all balls for a match with sequence strictly greater than `sinceSeq`, ordered ascending.
 */
export async function getMatchBallsSince(
  matchId: string,
  sinceSeq: number
): Promise<SerializedBall[]> {
  await ensureMatchExists(matchId);

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      sequence: { gt: sinceSeq },
    },
    orderBy: { sequence: 'asc' },
  });

  return balls.map(serializeBall);
}

export interface RecordBallOptions {
  resetIfCompleted?: boolean;
}

/**
 * Persist a delivery and update derived match state atomically inside a row-locked PostgreSQL transaction.
 */
export async function recordBallTransaction(
  matchId: string,
  inputOrFactory: DeliveryInputFactory,
  options: RecordBallOptions = {}
): Promise<{ ball: SerializedBall; match: SerializedMatch }> {
  const result = await prisma.$transaction(async (tx) => {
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

    const maxSeqAgg = await tx.ball.aggregate({
      where: { matchId },
      _max: { sequence: true },
    });
    const seq = Math.max(match.nextSequence, (maxSeqAgg._max.sequence ?? 0) + 1);

    let activeCycle = match.currentCycle;
    let effectiveMatch: MatchSeedInfo = {
      id: match.id,
      maxOvers: match.maxOvers,
      teamAName: match.teamAName,
      teamAShort: match.teamAShort,
      teamBName: match.teamBName,
      teamBShort: match.teamBShort,
      status: match.status,
    };

    let ballsInCycle: Ball[];

    if (match.status === MatchStatus.COMPLETED) {
      if (!options.resetIfCompleted) {
        throw new AppError('Match is already completed', 409, 'MATCH_ALREADY_COMPLETED');
      }
      await voidCyclePredictionsInTransaction(tx, matchId, match.currentCycle);
      activeCycle = match.currentCycle + 1;
      effectiveMatch = { ...effectiveMatch, status: MatchStatus.LIVE };
      ballsInCycle = [];
    } else {
      ballsInCycle = await tx.ball.findMany({
        where: { matchId, cycle: activeCycle },
        orderBy: { sequence: 'asc' },
      });
    }

    const derivedBefore = deriveMatchStats(effectiveMatch, ballsInCycle);
    const delivery =
      typeof inputOrFactory === 'function'
        ? inputOrFactory(derivedBefore, effectiveMatch)
        : inputOrFactory;

    const computed = computeNextDeliveryState(derivedBefore, delivery);

    const createdBall = await tx.ball.create({
      data: {
        matchId,
        cycle: activeCycle,
        innings: computed.innings,
        overNumber: computed.overNumber,
        ballNumber: computed.ballNumber,
        sequence: seq,
        isLegal: computed.isLegal,
        batsmanName: delivery.batsmanName,
        nonStrikerName: delivery.nonStrikerName ?? null,
        bowlerName: delivery.bowlerName,
        runsScored: delivery.runsScored,
        extras: delivery.extras,
        extraType: delivery.extraType,
        isBoundary: computed.isBoundary,
        isSix: computed.isSix,
        isWicket: delivery.isWicket,
        wicketType: delivery.wicketType,
        dismissedPlayer: delivery.isWicket
          ? (delivery.dismissedPlayer ?? delivery.batsmanName)
          : null,
        commentary: delivery.commentary ?? null,
        totalRuns: computed.totalRunsAfterBall,
        totalWickets: computed.totalWicketsAfterBall,
      },
    });

    const allCycleBalls = [...ballsInCycle, createdBall];
    const derivedAfter = deriveMatchStats(effectiveMatch, allCycleBalls);

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: {
        status: derivedAfter.status,
        currentInnings: derivedAfter.currentInnings,
        battingTeam: derivedAfter.battingTeam,
        teamAScore: derivedAfter.innings1.runs,
        teamAWickets: derivedAfter.innings1.wickets,
        teamALegalBalls: derivedAfter.innings1.legalBalls,
        teamAOvers: new Prisma.Decimal(derivedAfter.innings1.overs),
        teamAExtras: derivedAfter.innings1.extras.total,
        teamBScore: derivedAfter.innings2.runs,
        teamBWickets: derivedAfter.innings2.wickets,
        teamBLegalBalls: derivedAfter.innings2.legalBalls,
        teamBOvers: new Prisma.Decimal(derivedAfter.innings2.overs),
        teamBExtras: derivedAfter.innings2.extras.total,
        targetRuns: derivedAfter.targetRuns,
        winnerTeam: derivedAfter.winnerTeam,
        resultSummary: derivedAfter.resultSummary,
        currentCycle: activeCycle,
        nextSequence: seq + 1,
        startedAt: match.startedAt ?? new Date(),
        endedAt: derivedAfter.status === MatchStatus.COMPLETED ? new Date() : null,
      },
    });

    await resolvePredictionsInTransaction(tx, matchId, activeCycle, derivedAfter, allCycleBalls);

    return {
      ball: serializeBall(createdBall),
      match: serializeMatch(updatedMatch, derivedAfter),
    };
  });

  // Broadcast strictly AFTER PostgreSQL transaction commit.
  matchEventBus.publishBall({
    type: 'ball',
    matchId: result.ball.matchId,
    seq: result.ball.seq,
    ball: result.ball,
  });

  // Trigger non-blocking asynchronous commentary generation & broadcast.
  enqueueBallCommentary(result.ball);

  return result;
}
