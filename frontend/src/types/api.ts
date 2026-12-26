export type UserRole = 'FAN' | 'ADMIN';

export interface PublicUser {
  id: string;
  email: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export type MatchFormat = 'T20' | 'ODI' | 'TEST' | 'T10';
export type MatchStatus = 'UPCOMING' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED' | 'ABANDONED';
export type ExtraType = 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE' | 'PENALTY';
export type WicketType =
  | 'NONE'
  | 'BOWLED'
  | 'CAUGHT'
  | 'LBW'
  | 'RUN_OUT'
  | 'STUMPED'
  | 'HIT_WICKET'
  | 'RETIRED_HURT'
  | 'OBSTRUCTING_FIELD';

export interface ExtrasBreakdown {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  penalties: number;
  total: number;
}

export interface TeamMatchStats {
  name: string;
  shortName: string;
  score: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: ExtrasBreakdown;
}

export interface MatchSummary {
  id: string;
  externalId: string | null;
  title: string;
  seriesName: string | null;
  format: MatchFormat;
  status: MatchStatus;
  venue: string | null;
  scheduledAt: string;
  startedAt: string | null;
  endedAt: string | null;
  maxOvers: number;
  currentInnings: 1 | 2;
  currentCycle: number;
  nextSequence: number;
  battingTeam: string;
  targetRuns: number | null;
  winnerTeam: string | null;
  resultSummary: string | null;
  totalBalls: number;
  teamA: TeamMatchStats;
  teamB: TeamMatchStats;
  createdAt: string;
  updatedAt: string;
}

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
  extraType: ExtraType;
  isLegalDelivery: boolean;
  isBoundary: boolean;
  isSix: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedPlayer: string | null;
  commentary: string | null;
  totalRuns: number;
  totalWickets: number;
  createdAt: string;
  commentarySource?: 'ai' | 'fallback';
}

export type PredictionBucket = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'PENDING' | 'SCORED' | 'WON' | 'LOST' | 'VOID';

export interface MatchPrediction {
  id: string;
  matchId: string;
  userId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  pointsAwarded: number;
  resolvedAt: string | null;
  createdAt: string;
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

export interface LeaderboardResponse {
  matchId: string;
  cycle: number;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  userId: string;
  username: string;
  displayName: string | null;
  type: 'USER' | 'SYSTEM' | 'MODERATOR';
  text: string;
  createdAt: string;
}

export type WsInboundEvent =
  | {
      type: 'ball';
      matchId: string;
      seq: number;
      ball: SerializedBall;
    }
  | {
      type: 'commentary';
      matchId: string;
      ballId: string;
      seq: number;
      commentary: string;
      source: 'ai' | 'fallback';
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessageItem;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };
