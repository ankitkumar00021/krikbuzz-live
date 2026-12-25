import { ExtraType, WicketType } from '@prisma/client';
import { logger } from '../utils/logger';
import type { SimulateMatchInput, SimulationOutcome } from '../validators/match.validator';
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  recordBallTransaction,
  type SerializedBall,
  type SerializedMatch,
} from './match.service';
import type { DeliveryInput, DerivedMatchStats, MatchSeedInfo } from './scoring.service';

const DEFAULT_SIMULATOR_INTERVAL_MS = 2500;

const TEAM_A_BATTERS = [
  'A. Sharma (Demo)',
  'R. Verma (Demo)',
  'S. Suryavanshi (Demo)',
  'I. Kishan (Demo)',
  'H. Pandya (Demo)',
  'T. Varma (Demo)',
  'N. Wadhera (Demo)',
  'P. Chawla (Demo)',
  'J. Bumrah (Demo)',
  'A. Madhwal (Demo)',
  'K. Kartikeya (Demo)',
] as const;

const TEAM_B_BATTERS = [
  'V. Kohli (Demo)',
  'F. du Plessis (Demo)',
  'R. Patidar (Demo)',
  'G. Maxwell (Demo)',
  'C. Green (Demo)',
  'D. Karthik (Demo)',
  'M. Lomror (Demo)',
  'K. Sharma (Demo)',
  'M. Siraj (Demo)',
  'Y. Dayal (Demo)',
  'L. Ferguson (Demo)',
] as const;

const TEAM_A_BOWLERS = [
  'J. Bumrah (Demo)',
  'H. Pandya (Demo)',
  'P. Chawla (Demo)',
  'A. Madhwal (Demo)',
  'K. Kartikeya (Demo)',
] as const;

const TEAM_B_BOWLERS = [
  'M. Siraj (Demo)',
  'L. Ferguson (Demo)',
  'Y. Dayal (Demo)',
  'G. Maxwell (Demo)',
  'K. Sharma (Demo)',
] as const;

const OUTCOME_WEIGHTS: ReadonlyArray<{ outcome: SimulationOutcome; weight: number }> = [
  { outcome: 'DOT', weight: 30 },
  { outcome: 'SINGLE', weight: 30 },
  { outcome: 'TWO', weight: 10 },
  { outcome: 'THREE', weight: 3 },
  { outcome: 'FOUR', weight: 11 },
  { outcome: 'SIX', weight: 5 },
  { outcome: 'WICKET', weight: 5 },
  { outcome: 'WIDE', weight: 3 },
  { outcome: 'NO_BALL', weight: 1 },
  { outcome: 'BYE', weight: 1 },
  { outcome: 'LEG_BYE', weight: 1 },
];

const WICKET_TYPES: ReadonlyArray<WicketType> = [
  WicketType.CAUGHT,
  WicketType.BOWLED,
  WicketType.LBW,
  WicketType.RUN_OUT,
  WicketType.STUMPED,
];

function pickRandomOutcome(randomFn: () => number = Math.random): SimulationOutcome {
  const totalWeight = OUTCOME_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);
  let target = randomFn() * totalWeight;
  for (const item of OUTCOME_WEIGHTS) {
    target -= item.weight;
    if (target <= 0) {
      return item.outcome;
    }
  }
  return 'DOT';
}

function getPlayersForState(
  derived: DerivedMatchStats,
  match: MatchSeedInfo
): { batsmanName: string; nonStrikerName: string; bowlerName: string } {
  const isInnings1 = derived.currentInnings === 1;
  const activeInnings = isInnings1 ? derived.innings1 : derived.innings2;
  const batters = isInnings1 ? TEAM_A_BATTERS : TEAM_B_BATTERS;
  const bowlers = isInnings1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;

  // Pick realistic demo batter pair based on wickets fallen and legal balls
  const strikerIdx = Math.min(activeInnings.wickets, batters.length - 1);
  const nonStrikerIdx = Math.min(activeInnings.wickets + 1, batters.length - 1);
  const overIndex = Math.floor(activeInnings.legalBalls / 6);
  const bowlerIdx = overIndex % bowlers.length;

  const fallbackTeamLabel = isInnings1 ? match.teamAShort : match.teamBShort;
  return {
    batsmanName: batters[strikerIdx] ?? `${fallbackTeamLabel} Batter (Demo)`,
    nonStrikerName: batters[nonStrikerIdx] ?? `${fallbackTeamLabel} Partner (Demo)`,
    bowlerName: bowlers[bowlerIdx] ?? 'Demo Bowler',
  };
}

/**
 * Convert an outcome preset into a valid cricket DeliveryInput with demo commentary.
 */
export function buildDeliveryFromOutcome(
  outcome: SimulationOutcome,
  derived: DerivedMatchStats,
  match: MatchSeedInfo,
  overrides: Partial<
    Pick<
      DeliveryInput,
      'batsmanName' | 'nonStrikerName' | 'bowlerName' | 'commentary' | 'dismissedPlayer' | 'wicketType'
    >
  > = {},
  randomFn: () => number = Math.random
): DeliveryInput {
  const players = getPlayersForState(derived, match);
  const batsmanName = overrides.batsmanName ?? players.batsmanName;
  const nonStrikerName = overrides.nonStrikerName ?? players.nonStrikerName;
  const bowlerName = overrides.bowlerName ?? players.bowlerName;

  switch (outcome) {
    case 'DOT':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 0,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, no run.`,
      };
    case 'SINGLE':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 1,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, 1 run pushed into the gap.`,
      };
    case 'TWO':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 2,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, 2 runs! Good running.`,
      };
    case 'THREE':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 3,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, 3 runs chased down near the rope.`,
      };
    case 'FOUR':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 4,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, FOUR! Cracked through the covers.`,
      };
    case 'SIX':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 6,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, SIX! Launched high over long-on.`,
      };
    case 'WICKET': {
      const chosenWicket =
        overrides.wicketType && overrides.wicketType !== WicketType.NONE
          ? overrides.wicketType
          : (WICKET_TYPES[Math.floor(randomFn() * WICKET_TYPES.length)] ?? WicketType.CAUGHT);
      const dismissedPlayer = overrides.dismissedPlayer ?? batsmanName;
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 0,
        extras: 0,
        extraType: ExtraType.NONE,
        isWicket: true,
        wicketType: chosenWicket,
        dismissedPlayer,
        commentary:
          overrides.commentary ??
          `${bowlerName} to ${batsmanName}, OUT! ${chosenWicket} — ${dismissedPlayer} departs.`,
      };
    }
    case 'WIDE':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, WIDE down the leg side.`,
      };
    case 'NO_BALL':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 0,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} oversteps, NO BALL! Free hit coming up.`,
      };
    case 'BYE':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 0,
        extras: 1,
        extraType: ExtraType.BYE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, 1 bye sneaked through.`,
      };
    case 'LEG_BYE':
      return {
        batsmanName,
        nonStrikerName,
        bowlerName,
        runsScored: 0,
        extras: 1,
        extraType: ExtraType.LEG_BYE,
        isWicket: false,
        wicketType: WicketType.NONE,
        commentary: overrides.commentary ?? `${bowlerName} to ${batsmanName}, 1 leg bye off the pads.`,
      };
  }
}

/**
 * Simulate one or more deliveries for a match via the transactional persistence service.
 */
export async function simulateDeliveriesForMatch(
  matchId: string,
  input: SimulateMatchInput
): Promise<{
  match: SerializedMatch;
  balls: SerializedBall[];
  latestBall: SerializedBall;
}> {
  const balls: SerializedBall[] = [];
  let latestMatch: SerializedMatch | null = null;

  for (let i = 0; i < input.count; i++) {
    const result = await recordBallTransaction(
      matchId,
      (derived, match) => {
        const players = getPlayersForState(derived, match);

        if (
          input.runsScored !== undefined ||
          input.extras !== undefined ||
          input.extraType !== undefined ||
          input.isWicket !== undefined ||
          input.wicketType !== undefined
        ) {
          const isWicket = input.isWicket ?? (input.wicketType !== undefined && input.wicketType !== WicketType.NONE);
          const wicketType = isWicket
            ? (input.wicketType && input.wicketType !== WicketType.NONE
                ? input.wicketType
                : WicketType.CAUGHT)
            : WicketType.NONE;

          return {
            batsmanName: input.batsmanName ?? players.batsmanName,
            nonStrikerName: input.nonStrikerName ?? players.nonStrikerName,
            bowlerName: input.bowlerName ?? players.bowlerName,
            runsScored: input.runsScored ?? 0,
            extras: input.extras ?? 0,
            extraType: input.extraType ?? ExtraType.NONE,
            isWicket,
            wicketType,
            dismissedPlayer: isWicket
              ? (input.dismissedPlayer ?? input.batsmanName ?? players.batsmanName)
              : null,
            commentary: input.commentary ?? null,
          };
        }

        const outcome = input.outcome ?? pickRandomOutcome();
        return buildDeliveryFromOutcome(outcome, derived, match, {
          batsmanName: input.batsmanName,
          nonStrikerName: input.nonStrikerName,
          bowlerName: input.bowlerName,
          commentary: input.commentary,
          dismissedPlayer: input.dismissedPlayer,
          wicketType: input.wicketType,
        });
      },
      { resetIfCompleted: input.resetIfCompleted }
    );

    balls.push(result.ball);
    latestMatch = result.match;
  }

  const latestBall = balls[balls.length - 1];
  if (!latestMatch || !latestBall) {
    throw new Error('Simulation failed to record any delivery');
  }

  return {
    match: latestMatch,
    balls,
    latestBall,
  };
}

let simulatorTimer: NodeJS.Timeout | null = null;
let simulatorTickInFlight = false;

export function isDemoSimulatorRunning(): boolean {
  return simulatorTimer !== null;
}

async function runDemoSimulatorTick(): Promise<void> {
  if (simulatorTickInFlight) {
    return;
  }

  simulatorTickInFlight = true;
  try {
    const result = await recordBallTransaction(
      DEMO_MATCH_ID,
      (derived, match) => {
        const outcome = pickRandomOutcome();
        return buildDeliveryFromOutcome(outcome, derived, match);
      },
      { resetIfCompleted: true }
    );

    logger.debug('Demo simulator persisted ball', {
      matchId: DEMO_MATCH_ID,
      seq: result.ball.seq,
      innings: result.ball.innings,
      overLabel: result.ball.overLabel,
      status: result.match.status,
    });
  } catch (error) {
    logger.error('Demo simulator tick failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    simulatorTickInFlight = false;
  }
}

/**
 * Start the singleton background simulator for match ID 'demo'.
 * Prevents multiple concurrent simulator loops.
 */
export async function startDemoSimulator(
  intervalMs: number = DEFAULT_SIMULATOR_INTERVAL_MS
): Promise<boolean> {
  if (simulatorTimer !== null) {
    logger.warn('Demo simulator is already running; skipping duplicate start.');
    return false;
  }

  await ensureDemoMatch();

  // Trigger an initial ball tick on startup, then continue on the fixed interval.
  void runDemoSimulatorTick();

  simulatorTimer = setInterval(() => {
    void runDemoSimulatorTick();
  }, intervalMs);

  // Do not prevent clean process exit if explicitly unreferenced during shutdown
  simulatorTimer.unref?.();

  logger.info('Demo match simulator started', {
    matchId: DEMO_MATCH_ID,
    intervalMs,
  });

  return true;
}

/**
 * Stop the singleton demo match simulator loop cleanly.
 */
export function stopDemoSimulator(): void {
  if (simulatorTimer !== null) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
    logger.info('Demo match simulator stopped');
  }
}
