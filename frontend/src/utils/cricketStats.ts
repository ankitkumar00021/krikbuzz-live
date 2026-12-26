import type { MatchSummary, SerializedBall } from '../types/api';

export interface ActiveBatterRow {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  isOnStrike: boolean;
}

export interface CurrentBowlerRow {
  name: string;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: string;
}

export interface PartnershipStats {
  runs: number;
  balls: number;
}

export interface DerivedInningsLiveDetails {
  cycleBalls: SerializedBall[];
  activeInningsBalls: SerializedBall[];
  activeBatters: ActiveBatterRow[];
  currentBowler: CurrentBowlerRow | null;
  partnership: PartnershipStats;
  currentOverNumber: number;
  currentOverBalls: SerializedBall[];
  recentBalls: SerializedBall[];
}

export function formatBallChipLabel(ball: SerializedBall): string {
  if (ball.isWicket && ball.wicketType !== 'RETIRED_HURT') {
    return 'W';
  }
  if (ball.extraType === 'WIDE') {
    return `${ball.extras}wd`;
  }
  if (ball.extraType === 'NO_BALL') {
    return `${ball.runsScored + ball.extras}nb`;
  }
  if (ball.extraType === 'BYE') {
    return `${ball.extras}b`;
  }
  if (ball.extraType === 'LEG_BYE') {
    return `${ball.extras}lb`;
  }
  return String(ball.runsScored);
}

/**
 * Derive active batsmen, current bowler, partnership, and over strips strictly
 * from persisted delivery records (zero hardcoded or fabricated statistics).
 */
export function deriveLiveMatchDetails(
  match: MatchSummary,
  allBalls: SerializedBall[]
): DerivedInningsLiveDetails {
  const cycleBalls = allBalls.filter((b) => b.cycle === match.currentCycle);
  const activeInningsBalls = cycleBalls.filter((b) => b.innings === match.currentInnings);

  const latestBall = activeInningsBalls[activeInningsBalls.length - 1] ?? null;

  // Compute batter stats for the active innings
  const batterStats = new Map<
    string,
    { runs: number; balls: number; fours: number; sixes: number }
  >();

  for (const ball of activeInningsBalls) {
    const prev = batterStats.get(ball.batsmanName) ?? {
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
    };
    prev.runs += ball.runsScored;
    if (ball.extraType !== 'WIDE') {
      prev.balls += 1;
    }
    if (ball.runsScored === 4) prev.fours += 1;
    if (ball.runsScored === 6) prev.sixes += 1;
    batterStats.set(ball.batsmanName, prev);
  }

  const activeBatters: ActiveBatterRow[] = [];
  if (latestBall) {
    const names = [latestBall.batsmanName];
    if (latestBall.nonStrikerName && latestBall.nonStrikerName !== latestBall.batsmanName) {
      names.push(latestBall.nonStrikerName);
    }

    for (const name of names) {
      const stat = batterStats.get(name) ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
      const sr = stat.balls > 0 ? ((stat.runs / stat.balls) * 100).toFixed(1) : '0.0';
      activeBatters.push({
        name,
        runs: stat.runs,
        balls: stat.balls,
        fours: stat.fours,
        sixes: stat.sixes,
        strikeRate: sr,
        isOnStrike: name === latestBall.batsmanName,
      });
    }
  }

  // Compute current bowler stats in the active innings
  let currentBowler: CurrentBowlerRow | null = null;
  if (latestBall) {
    let legalBalls = 0;
    let runsConceded = 0;
    let wickets = 0;

    for (const ball of activeInningsBalls) {
      if (ball.bowlerName !== latestBall.bowlerName) continue;
      if (ball.isLegalDelivery) legalBalls += 1;
      if (ball.extraType !== 'BYE' && ball.extraType !== 'LEG_BYE') {
        runsConceded += ball.runsScored + ball.extras;
      }
      if (
        ball.isWicket &&
        ball.wicketType !== 'NONE' &&
        ball.wicketType !== 'RUN_OUT' &&
        ball.wicketType !== 'RETIRED_HURT' &&
        ball.wicketType !== 'OBSTRUCTING_FIELD'
      ) {
        wickets += 1;
      }
    }

    const completedOvers = Math.floor(legalBalls / 6);
    const ballsInOver = legalBalls % 6;
    const overs = `${completedOvers}.${ballsInOver}`;
    const economy = legalBalls > 0 ? ((runsConceded * 6) / legalBalls).toFixed(2) : '0.00';

    currentBowler = {
      name: latestBall.bowlerName,
      overs,
      runsConceded,
      wickets,
      economy,
    };
  }

  // Compute partnership since last wicket in active innings
  let lastWicketIdx = -1;
  for (let i = activeInningsBalls.length - 1; i >= 0; i--) {
    const b = activeInningsBalls[i]!;
    if (b.isWicket && b.wicketType !== 'RETIRED_HURT') {
      lastWicketIdx = i;
      break;
    }
  }

  const partnershipBalls = activeInningsBalls.slice(lastWicketIdx + 1);
  const partnership: PartnershipStats = {
    runs: partnershipBalls.reduce((sum, b) => sum + b.totalRunsOnBall, 0),
    balls: partnershipBalls.filter((b) => b.isLegalDelivery).length,
  };

  const activeTeamStats = match.currentInnings === 1 ? match.teamA : match.teamB;
  const currentOverNumber = Math.floor(activeTeamStats.legalBalls / 6);
  const currentOverBalls = activeInningsBalls.filter((b) => b.overNumber === currentOverNumber);
  const recentBalls = [...cycleBalls].slice(-12).reverse();

  return {
    cycleBalls,
    activeInningsBalls,
    activeBatters,
    currentBowler,
    partnership,
    currentOverNumber,
    currentOverBalls,
    recentBalls,
  };
}
