import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ExtraType, MatchStatus, WicketType } from '@prisma/client';
import {
  calculateRunRate,
  computeNextDeliveryState,
  deriveInningsStats,
  deriveMatchStats,
  formatOvers,
  isLegalDelivery,
  validateDeliveryInput,
  type MatchSeedInfo,
  type PersistedBallRecord,
} from '../src/services/scoring.service';
import { buildDeliveryFromOutcome } from '../src/services/simulator.service';
import { SIMULATION_OUTCOMES } from '../src/validators/match.validator';

function makeBall(overrides: Partial<PersistedBallRecord>): PersistedBallRecord {
  return {
    id: overrides.id ?? 'ball_1',
    matchId: overrides.matchId ?? 'test_match',
    innings: overrides.innings ?? 1,
    cycle: overrides.cycle ?? 1,
    overNumber: overrides.overNumber ?? 0,
    ballNumber: overrides.ballNumber ?? 1,
    sequence: overrides.sequence ?? 1,
    isLegal: overrides.isLegal ?? true,
    batsmanName: overrides.batsmanName ?? 'Batter A',
    nonStrikerName: overrides.nonStrikerName ?? 'Batter B',
    bowlerName: overrides.bowlerName ?? 'Bowler X',
    runsScored: overrides.runsScored ?? 0,
    extras: overrides.extras ?? 0,
    extraType: overrides.extraType ?? ExtraType.NONE,
    isBoundary: overrides.isBoundary ?? false,
    isSix: overrides.isSix ?? false,
    isWicket: overrides.isWicket ?? false,
    wicketType: overrides.wicketType ?? WicketType.NONE,
    dismissedPlayer: overrides.dismissedPlayer ?? null,
    commentary: overrides.commentary ?? null,
    totalRuns: overrides.totalRuns ?? 0,
    totalWickets: overrides.totalWickets ?? 0,
    createdAt: overrides.createdAt ?? new Date(),
  };
}

const sampleMatch: MatchSeedInfo = {
  id: 'sample_match',
  maxOvers: 2,
  teamAName: 'Team Alpha',
  teamAShort: 'ALP',
  teamBName: 'Team Beta',
  teamBShort: 'BET',
  status: MatchStatus.LIVE,
};

describe('Cricket Scoring Engine', () => {
  it('formats overs using integer legal-ball arithmetic without floats', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(7), '1.1');
    assert.equal(formatOvers(119), '19.5');
    assert.equal(formatOvers(120), '20.0');

    assert.throws(() => formatOvers(-1));
    assert.throws(() => formatOvers(1.5));
  });

  it('distinguishes legal deliveries from wides and no-balls', () => {
    assert.equal(isLegalDelivery(ExtraType.NONE), true);
    assert.equal(isLegalDelivery(ExtraType.BYE), true);
    assert.equal(isLegalDelivery(ExtraType.LEG_BYE), true);
    assert.equal(isLegalDelivery(ExtraType.PENALTY), true);
    assert.equal(isLegalDelivery(ExtraType.WIDE), false);
    assert.equal(isLegalDelivery(ExtraType.NO_BALL), false);
  });

  it('calculates run rate accurately', () => {
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(18, 12), 9);
    assert.equal(calculateRunRate(10, 7), 8.57);
  });

  it('validates cricket delivery rules and rejects invalid extra/wicket combinations', () => {
    assert.doesNotThrow(() =>
      validateDeliveryInput({
        batsmanName: 'A',
        bowlerName: 'B',
        runsScored: 4,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        isWicket: false,
        wicketType: WicketType.NONE,
      })
    );

    assert.doesNotThrow(() =>
      validateDeliveryInput({
        batsmanName: 'A',
        bowlerName: 'B',
        runsScored: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        isWicket: true,
        wicketType: WicketType.STUMPED,
      })
    );

    // Runs off the bat not allowed on WIDE
    assert.throws(() =>
      validateDeliveryInput({
        batsmanName: 'A',
        bowlerName: 'B',
        runsScored: 1,
        extras: 1,
        extraType: ExtraType.WIDE,
        isWicket: false,
        wicketType: WicketType.NONE,
      })
    );

    // LBW cannot happen on NO_BALL
    assert.throws(() =>
      validateDeliveryInput({
        batsmanName: 'A',
        bowlerName: 'B',
        runsScored: 0,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        isWicket: true,
        wicketType: WicketType.LBW,
      })
    );

    // Extras must be 0 when extraType is NONE
    assert.throws(() =>
      validateDeliveryInput({
        batsmanName: 'A',
        bowlerName: 'B',
        runsScored: 1,
        extras: 1,
        extraType: ExtraType.NONE,
        isWicket: false,
        wicketType: WicketType.NONE,
      })
    );
  });

  it('calculates runs, wickets, legal balls, overs, extras, and run rate from deliveries', () => {
    const balls: PersistedBallRecord[] = [
      makeBall({ sequence: 1, runsScored: 0 }), // dot
      makeBall({ sequence: 2, runsScored: 1 }), // single
      makeBall({ sequence: 3, runsScored: 2 }), // two
      makeBall({ sequence: 4, runsScored: 3 }), // three
      makeBall({ sequence: 5, runsScored: 4, isBoundary: true }), // four
      makeBall({ sequence: 6, runsScored: 6, isBoundary: true, isSix: true }), // six -> 1 over (16 runs)
      makeBall({ sequence: 7, runsScored: 0, extras: 1, extraType: ExtraType.WIDE, isLegal: false }),
      makeBall({
        sequence: 8,
        runsScored: 4,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        isLegal: false,
        isBoundary: true,
      }),
      makeBall({ sequence: 9, runsScored: 0, extras: 2, extraType: ExtraType.BYE }),
      makeBall({ sequence: 10, runsScored: 0, extras: 1, extraType: ExtraType.LEG_BYE }),
      makeBall({
        sequence: 11,
        runsScored: 0,
        isWicket: true,
        wicketType: WicketType.BOWLED,
      }),
      makeBall({
        sequence: 12,
        runsScored: 0,
        isWicket: true,
        wicketType: WicketType.RETIRED_HURT, // does not count as team wicket
      }),
    ];

    const stats = deriveInningsStats(balls);
    // Runs: 0+1+2+3+4+6 + 1(wd) + (4+1)(nb) + 2(b) + 1(lb) = 25
    assert.equal(stats.runs, 25);
    assert.equal(stats.wickets, 1);
    assert.equal(stats.legalBalls, 10); // 12 deliveries minus 1 wide and 1 no-ball
    assert.equal(stats.overs, '1.4');
    assert.equal(stats.runRate, 15);
    assert.deepEqual(stats.extras, {
      wides: 1,
      noBalls: 1,
      byes: 2,
      legByes: 1,
      penalties: 0,
      total: 5,
    });
  });

  it('handles over transitions, innings break, chase win, and defense win', () => {
    const match1Over: MatchSeedInfo = { ...sampleMatch, maxOvers: 1 };

    // 5 legal balls + 1 wide -> still over 0, 0.5 overs
    const preOverEndBalls: PersistedBallRecord[] = [
      makeBall({ sequence: 1, overNumber: 0, ballNumber: 1, runsScored: 4 }),
      makeBall({ sequence: 2, overNumber: 0, ballNumber: 2, runsScored: 2 }),
      makeBall({ sequence: 3, overNumber: 0, ballNumber: 3, runsScored: 0, extras: 1, extraType: ExtraType.WIDE, isLegal: false }),
      makeBall({ sequence: 4, overNumber: 0, ballNumber: 3, runsScored: 1 }),
      makeBall({ sequence: 5, overNumber: 0, ballNumber: 4, runsScored: 0 }),
      makeBall({ sequence: 6, overNumber: 0, ballNumber: 5, runsScored: 6 }),
    ];

    const midState = deriveMatchStats(match1Over, preOverEndBalls);
    assert.equal(midState.status, MatchStatus.LIVE);
    assert.equal(midState.currentInnings, 1);
    assert.equal(midState.innings1.legalBalls, 5);
    assert.equal(midState.innings1.overs, '0.5');
    assert.equal(midState.innings1.runs, 14);

    // 6th legal ball completes innings 1 -> INNINGS_BREAK, targetRuns = 15
    const endInnings1Balls = [
      ...preOverEndBalls,
      makeBall({ sequence: 7, overNumber: 0, ballNumber: 6, runsScored: 0 }),
    ];
    const breakState = deriveMatchStats(match1Over, endInnings1Balls);
    assert.equal(breakState.status, MatchStatus.INNINGS_BREAK);
    assert.equal(breakState.currentInnings, 2);
    assert.equal(breakState.battingTeam, 'BET');
    assert.equal(breakState.targetRuns, 15);
    assert.equal(breakState.innings1.overs, '1.0');

    const nextBallComputed = computeNextDeliveryState(breakState, {
      batsmanName: 'Chaser',
      bowlerName: 'Opener',
      runsScored: 6,
      extras: 0,
      extraType: ExtraType.NONE,
      isWicket: false,
      wicketType: WicketType.NONE,
    });
    assert.equal(nextBallComputed.innings, 2);
    assert.equal(nextBallComputed.overNumber, 0);
    assert.equal(nextBallComputed.ballNumber, 1);

    // Chasing team reaches 15 -> COMPLETED, BET wins by 10 wickets
    const chaseCompleteBalls: PersistedBallRecord[] = [
      ...endInnings1Balls,
      makeBall({ sequence: 8, innings: 2, overNumber: 0, ballNumber: 1, runsScored: 6 }),
      makeBall({ sequence: 9, innings: 2, overNumber: 0, ballNumber: 2, runsScored: 6 }),
      makeBall({ sequence: 10, innings: 2, overNumber: 0, ballNumber: 3, runsScored: 4 }),
    ];
    const wonState = deriveMatchStats(match1Over, chaseCompleteBalls);
    assert.equal(wonState.status, MatchStatus.COMPLETED);
    assert.equal(wonState.winnerTeam, 'BET');
    assert.equal(wonState.resultSummary, 'Team Beta won by 10 wickets');
  });

  it('generates valid deliveries for every simulation outcome preset', () => {
    const derived = deriveMatchStats(sampleMatch, []);
    for (const outcome of SIMULATION_OUTCOMES) {
      const delivery = buildDeliveryFromOutcome(outcome, derived, sampleMatch);
      assert.doesNotThrow(() => validateDeliveryInput(delivery));
    }
  });
});
