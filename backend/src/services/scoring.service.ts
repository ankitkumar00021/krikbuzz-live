import { ExtraType, MatchStatus, WicketType } from '@prisma/client';
import { AppError } from '../utils/AppError';

export interface DeliveryInput {
  runsScored: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedPlayer?: string | null;
  batsmanName: string;
  nonStrikerName?: string | null;
  bowlerName: string;
  commentary?: string | null;
}

export interface PersistedBallRecord {
  id: string;
  matchId: string;
  innings: number;
  cycle: number;
  overNumber: number;
  ballNumber: number;
  sequence: number;
  isLegal: boolean;
  batsmanName: string;
  nonStrikerName: string | null;
  bowlerName: string;
  runsScored: number;
  extras: number;
  extraType: ExtraType;
  isBoundary: boolean;
  isSix: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedPlayer: string | null;
  commentary: string | null;
  totalRuns: number;
  totalWickets: number;
  createdAt: Date;
}

export interface ExtrasBreakdown {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  penalties: number;
  total: number;
}

export interface InningsAggregate {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: ExtrasBreakdown;
}

export interface MatchSeedInfo {
  id: string;
  maxOvers: number;
  teamAName: string;
  teamAShort: string;
  teamBName: string;
  teamBShort: string;
  status: MatchStatus;
}

export interface DerivedMatchStats {
  innings1: InningsAggregate;
  innings2: InningsAggregate;
  currentInnings: 1 | 2;
  maxOvers: number;
  targetRuns: number | null;
  status: MatchStatus;
  battingTeam: string;
  winnerTeam: string | null;
  resultSummary: string | null;
  totalBalls: number;
}

export interface ComputedDeliveryState {
  innings: 1 | 2;
  overNumber: number;
  ballNumber: number;
  isLegal: boolean;
  isBoundary: boolean;
  isSix: boolean;
  totalRunsAfterBall: number;
  totalWicketsAfterBall: number;
}

/**
 * Determine whether a delivery counts as a legal ball toward the 6-ball over.
 * Wides and no-balls do not consume a legal delivery.
 */
export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== ExtraType.WIDE && extraType !== ExtraType.NO_BALL;
}

/**
 * Format cricket overs strictly from integer legal ball count without floating-point arithmetic.
 */
export function formatOvers(legalBalls: number): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new AppError('legalBalls must be a non-negative integer', 400, 'INVALID_BALL_COUNT');
  }
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Compute cricket run rate (runs per 6 legal balls) rounded to 2 decimal places.
 */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function emptyExtras(): ExtrasBreakdown {
  return {
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penalties: 0,
    total: 0,
  };
}

function isTeamWicket(isWicket: boolean, wicketType: WicketType): boolean {
  return isWicket && wicketType !== WicketType.NONE && wicketType !== WicketType.RETIRED_HURT;
}

/**
 * Validate cricket delivery rules before applying or persisting a ball.
 */
export function validateDeliveryInput(input: DeliveryInput): void {
  if (!Number.isInteger(input.runsScored) || input.runsScored < 0 || input.runsScored > 6) {
    throw new AppError('runsScored must be an integer between 0 and 6', 400, 'INVALID_DELIVERY');
  }

  if (!Number.isInteger(input.extras) || input.extras < 0 || input.extras > 7) {
    throw new AppError('extras must be an integer between 0 and 7', 400, 'INVALID_DELIVERY');
  }

  if (input.extraType === ExtraType.NONE && input.extras !== 0) {
    throw new AppError('extras must be 0 when extraType is NONE', 400, 'INVALID_DELIVERY');
  }

  if (input.extraType !== ExtraType.NONE && input.extras < 1) {
    throw new AppError(
      `extras must be at least 1 when extraType is ${input.extraType}`,
      400,
      'INVALID_DELIVERY'
    );
  }

  if (
    (input.extraType === ExtraType.WIDE ||
      input.extraType === ExtraType.BYE ||
      input.extraType === ExtraType.LEG_BYE) &&
    input.runsScored !== 0
  ) {
    throw new AppError(
      `runsScored off the bat must be 0 for ${input.extraType}`,
      400,
      'INVALID_DELIVERY'
    );
  }

  if (input.isWicket && input.wicketType === WicketType.NONE) {
    throw new AppError(
      'wicketType must be specified when isWicket is true',
      400,
      'INVALID_DELIVERY'
    );
  }

  if (!input.isWicket && input.wicketType !== WicketType.NONE) {
    throw new AppError(
      'wicketType must be NONE when isWicket is false',
      400,
      'INVALID_DELIVERY'
    );
  }

  if (
    input.isWicket &&
    input.extraType === ExtraType.WIDE &&
    input.wicketType !== WicketType.STUMPED &&
    input.wicketType !== WicketType.RUN_OUT &&
    input.wicketType !== WicketType.HIT_WICKET
  ) {
    throw new AppError(
      `${input.wicketType} cannot occur off a WIDE delivery`,
      400,
      'INVALID_DELIVERY'
    );
  }

  if (
    input.isWicket &&
    input.extraType === ExtraType.NO_BALL &&
    input.wicketType !== WicketType.RUN_OUT &&
    input.wicketType !== WicketType.OBSTRUCTING_FIELD
  ) {
    throw new AppError(
      `${input.wicketType} cannot occur off a NO_BALL delivery`,
      400,
      'INVALID_DELIVERY'
    );
  }
}

/**
 * Derive complete innings statistics strictly from persisted delivery records.
 */
export function deriveInningsStats(
  balls: ReadonlyArray<
    Pick<PersistedBallRecord, 'runsScored' | 'extras' | 'extraType' | 'isWicket' | 'wicketType'>
  >
): InningsAggregate {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = emptyExtras();

  for (const ball of balls) {
    runs += ball.runsScored + ball.extras;

    if (isTeamWicket(ball.isWicket, ball.wicketType)) {
      wickets += 1;
    }

    if (isLegalDelivery(ball.extraType)) {
      legalBalls += 1;
    }

    extras.total += ball.extras;
    switch (ball.extraType) {
      case ExtraType.WIDE:
        extras.wides += ball.extras;
        break;
      case ExtraType.NO_BALL:
        extras.noBalls += ball.extras;
        break;
      case ExtraType.BYE:
        extras.byes += ball.extras;
        break;
      case ExtraType.LEG_BYE:
        extras.legByes += ball.extras;
        break;
      case ExtraType.PENALTY:
        extras.penalties += ball.extras;
        break;
      case ExtraType.NONE:
        break;
    }
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras,
  };
}

function isInningsFinished(innings: InningsAggregate, maxOvers: number): boolean {
  return innings.wickets >= 10 || innings.legalBalls >= maxOvers * 6;
}

/**
 * Derive complete match state, innings transitions, target, and result from persisted balls.
 */
export function deriveMatchStats(
  match: MatchSeedInfo,
  ballsInCurrentCycle: ReadonlyArray<PersistedBallRecord>
): DerivedMatchStats {
  const innings1Balls = ballsInCurrentCycle.filter((b) => b.innings === 1);
  const innings2Balls = ballsInCurrentCycle.filter((b) => b.innings === 2);

  const innings1 = deriveInningsStats(innings1Balls);
  const innings2 = deriveInningsStats(innings2Balls);
  const maxOvers = match.maxOvers;

  if (match.status === MatchStatus.ABANDONED) {
    return {
      innings1,
      innings2,
      currentInnings: innings2Balls.length > 0 ? 2 : 1,
      maxOvers,
      targetRuns: isInningsFinished(innings1, maxOvers) ? innings1.runs + 1 : null,
      status: MatchStatus.ABANDONED,
      battingTeam: innings2Balls.length > 0 ? match.teamBShort : match.teamAShort,
      winnerTeam: null,
      resultSummary: 'Match abandoned',
      totalBalls: ballsInCurrentCycle.length,
    };
  }

  if (ballsInCurrentCycle.length === 0) {
    return {
      innings1,
      innings2,
      currentInnings: 1,
      maxOvers,
      targetRuns: null,
      status: match.status === MatchStatus.LIVE ? MatchStatus.LIVE : MatchStatus.UPCOMING,
      battingTeam: match.teamAShort,
      winnerTeam: null,
      resultSummary: null,
      totalBalls: 0,
    };
  }

  const innings1Done = isInningsFinished(innings1, maxOvers);
  const targetRuns = innings1Done || innings2Balls.length > 0 ? innings1.runs + 1 : null;

  if (!innings1Done && innings2Balls.length === 0) {
    return {
      innings1,
      innings2,
      currentInnings: 1,
      maxOvers,
      targetRuns: null,
      status: MatchStatus.LIVE,
      battingTeam: match.teamAShort,
      winnerTeam: null,
      resultSummary: null,
      totalBalls: ballsInCurrentCycle.length,
    };
  }

  if (innings1Done && innings2Balls.length === 0) {
    return {
      innings1,
      innings2,
      currentInnings: 2,
      maxOvers,
      targetRuns,
      status: MatchStatus.INNINGS_BREAK,
      battingTeam: match.teamBShort,
      winnerTeam: null,
      resultSummary: `${match.teamBName} need ${targetRuns} runs to win`,
      totalBalls: ballsInCurrentCycle.length,
    };
  }

  // Innings 2 in progress or completed
  if (targetRuns !== null && innings2.runs >= targetRuns) {
    const wicketsRemaining = Math.max(0, 10 - innings2.wickets);
    return {
      innings1,
      innings2,
      currentInnings: 2,
      maxOvers,
      targetRuns,
      status: MatchStatus.COMPLETED,
      battingTeam: match.teamBShort,
      winnerTeam: match.teamBShort,
      resultSummary: `${match.teamBName} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`,
      totalBalls: ballsInCurrentCycle.length,
    };
  }

  if (isInningsFinished(innings2, maxOvers)) {
    if (innings2.runs < innings1.runs) {
      const margin = innings1.runs - innings2.runs;
      return {
        innings1,
        innings2,
        currentInnings: 2,
        maxOvers,
        targetRuns,
        status: MatchStatus.COMPLETED,
        battingTeam: match.teamBShort,
        winnerTeam: match.teamAShort,
        resultSummary: `${match.teamAName} won by ${margin} run${margin === 1 ? '' : 's'}`,
        totalBalls: ballsInCurrentCycle.length,
      };
    }

    return {
      innings1,
      innings2,
      currentInnings: 2,
      maxOvers,
      targetRuns,
      status: MatchStatus.COMPLETED,
      battingTeam: match.teamBShort,
      winnerTeam: 'TIE',
      resultSummary: 'Match tied',
      totalBalls: ballsInCurrentCycle.length,
    };
  }

  return {
    innings1,
    innings2,
    currentInnings: 2,
    maxOvers,
    targetRuns,
    status: MatchStatus.LIVE,
    battingTeam: match.teamBShort,
    winnerTeam: null,
    resultSummary:
      targetRuns !== null
        ? `${match.teamBName} need ${targetRuns - innings2.runs} runs to win`
        : null,
    totalBalls: ballsInCurrentCycle.length,
  };
}

/**
 * Compute over/ball coordinates and post-delivery totals for the next ball of the active innings.
 */
export function computeNextDeliveryState(
  derived: DerivedMatchStats,
  input: DeliveryInput
): ComputedDeliveryState {
  validateDeliveryInput(input);

  if (derived.status === MatchStatus.COMPLETED) {
    throw new AppError('Match is already completed', 409, 'MATCH_ALREADY_COMPLETED');
  }

  if (derived.status === MatchStatus.ABANDONED) {
    throw new AppError('Match has been abandoned', 409, 'MATCH_ABANDONED');
  }

  const innings = derived.currentInnings;
  const activeStats = innings === 1 ? derived.innings1 : derived.innings2;

  const overNumber = Math.floor(activeStats.legalBalls / 6);
  const ballNumber = (activeStats.legalBalls % 6) + 1;
  const isLegal = isLegalDelivery(input.extraType);
  const isBoundary = input.runsScored === 4 || input.runsScored === 6;
  const isSix = input.runsScored === 6;

  const totalRunsAfterBall = activeStats.runs + input.runsScored + input.extras;
  const totalWicketsAfterBall =
    activeStats.wickets + (isTeamWicket(input.isWicket, input.wicketType) ? 1 : 0);

  return {
    innings,
    overNumber,
    ballNumber,
    isLegal,
    isBoundary,
    isSix,
    totalRunsAfterBall,
    totalWicketsAfterBall,
  };
}
