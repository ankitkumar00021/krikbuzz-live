import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { MatchFormat, MatchStatus, PredictionStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createApp } from '../src/app';
import { disconnectDatabase, prisma } from '../src/config/prisma';
import { matchEventBus } from '../src/events/matchEventBus';
import { DEMO_MATCH_ID, recordBallTransaction } from '../src/services/match.service';
import { flushPendingCommentaryTasks } from '../src/services/ai/commentary.service';
import { deriveMatchStats } from '../src/services/scoring.service';
import {
  evaluateOverResolution,
  resolveActualBucket,
  resolvePredictionsInTransaction,
  scorePredictionBucket,
} from '../src/services/predictionScoring.service';

interface JsonResponse<T = any> {
  status: number;
  body: T;
}

async function requestJson<T = any>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): Promise<JsonResponse<T>> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, body: parsed };
}

function makeBallInput(
  overrides: Partial<{
    runsScored: number;
    extras: number;
    extraType: 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
    isWicket: boolean;
    wicketType: 'NONE' | 'BOWLED' | 'CAUGHT';
  }> = {}
) {
  return {
    batsmanName: 'Pred Batter',
    bowlerName: 'Pred Bowler',
    runsScored: overrides.runsScored ?? 0,
    extras: overrides.extras ?? 0,
    extraType: overrides.extraType ?? 'NONE',
    isWicket: overrides.isWicket ?? false,
    wicketType: overrides.wicketType ?? 'NONE',
  };
}

describe('Phase 4 Prediction Engine & Leaderboard', () => {
  const testRunSuffix = crypto.randomBytes(5).toString('hex');
  const createdMatchIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdPredictionIds: string[] = [];

  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let fanAToken = '';
  let fanAId = '';
  let fanBToken = '';
  let fanBId = '';
  let fanCToken = '';
  let fanCId = '';

  async function createFanUser(label: string, displayName: string): Promise<{ id: string; token: string }> {
    const email = `__test_pred_${label}_${testRunSuffix}@krikbuzz.local`;
    const res = await requestJson<{ token: string; user: { id: string } }>(
      baseUrl,
      '/api/auth/signup',
      {
        method: 'POST',
        body: {
          email,
          password: 'FanPassword123!',
          displayName,
        },
      }
    );
    assert.equal(res.status, 201);
    createdUserIds.push(res.body.user.id);
    return { id: res.body.user.id, token: res.body.token };
  }

  async function createTestMatch(suffix: string, maxOvers = 3): Promise<string> {
    const id = `__test_pred_${suffix}_${testRunSuffix}`;
    await prisma.match.create({
      data: {
        id,
        title: `Prediction Test Match ${suffix}`,
        format: MatchFormat.T20,
        status: MatchStatus.UPCOMING,
        teamAName: 'Pred Alpha',
        teamAShort: 'PRA',
        teamBName: 'Pred Beta',
        teamBShort: 'PRB',
        scheduledAt: new Date(),
        maxOvers,
        currentInnings: 1,
        battingTeam: 'PRA',
      },
    });
    createdMatchIds.push(id);
    return id;
  }

  before(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind test server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const adminHash = await bcrypt.hash('PredAdmin#1234', 10);
    const adminUser = await prisma.user.create({
      data: {
        email: `__test_pred_admin_${testRunSuffix}@krikbuzz.local`,
        username: `__test_pred_admin_${testRunSuffix}`,
        passwordHash: adminHash,
        displayName: 'Pred Admin',
        role: UserRole.ADMIN,
      },
    });
    createdUserIds.push(adminUser.id);

    const adminLogin = await requestJson<{ token: string }>(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: adminUser.email, password: 'PredAdmin#1234' },
    });
    assert.equal(adminLogin.status, 200);
    adminToken = adminLogin.body.token;

    const fanA = await createFanUser('fan_a', 'Zoya');
    const fanB = await createFanUser('fan_b', 'Aarav');
    const fanC = await createFanUser('fan_c', 'Meera');
    fanAId = fanA.id;
    fanAToken = fanA.token;
    fanBId = fanB.id;
    fanBToken = fanB.token;
    fanCId = fanC.id;
    fanCToken = fanC.token;
  });

  after(async () => {
    await flushPendingCommentaryTasks();
    if (createdPredictionIds.length > 0) {
      await prisma.prediction.deleteMany({ where: { id: { in: createdPredictionIds } } });
    }
    if (createdMatchIds.length > 0) {
      await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }

    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await disconnectDatabase();
  });

  it('scores bucket rules accurately (exact 10, adjacent 3, incorrect 0)', () => {
    assert.equal(resolveActualBucket(0), '0-5');
    assert.equal(resolveActualBucket(5), '0-5');
    assert.equal(resolveActualBucket(6), '6-10');
    assert.equal(resolveActualBucket(10), '6-10');
    assert.equal(resolveActualBucket(11), '11+');
    assert.equal(resolveActualBucket(28), '11+');

    assert.deepEqual(scorePredictionBucket('0-5', 5), { pointsAwarded: 10, outcome: 'EXACT' });
    assert.deepEqual(scorePredictionBucket('6-10', 8), { pointsAwarded: 10, outcome: 'EXACT' });
    assert.deepEqual(scorePredictionBucket('11+', 15), { pointsAwarded: 10, outcome: 'EXACT' });

    assert.deepEqual(scorePredictionBucket('0-5', 6), { pointsAwarded: 3, outcome: 'ADJACENT' });
    assert.deepEqual(scorePredictionBucket('6-10', 5), { pointsAwarded: 3, outcome: 'ADJACENT' });
    assert.deepEqual(scorePredictionBucket('6-10', 11), { pointsAwarded: 3, outcome: 'ADJACENT' });
    assert.deepEqual(scorePredictionBucket('11+', 10), { pointsAwarded: 3, outcome: 'ADJACENT' });

    assert.deepEqual(scorePredictionBucket('0-5', 11), { pointsAwarded: 0, outcome: 'INCORRECT' });
    assert.deepEqual(scorePredictionBucket('11+', 5), { pointsAwarded: 0, outcome: 'INCORRECT' });

    // Over with <6 legal balls stays PENDING while innings active, VOID when innings ends
    const partialBalls = [
      { overNumber: 0, isLegal: true, runsScored: 4, extras: 0 },
      { overNumber: 0, isLegal: false, runsScored: 4, extras: 1 },
    ];
    assert.deepEqual(evaluateOverResolution(partialBalls, 0, false), { status: 'PENDING' });
    assert.deepEqual(evaluateOverResolution(partialBalls, 0, true), {
      status: 'VOID',
      actualRuns: null,
    });
    assert.deepEqual(evaluateOverResolution([], 2, true), {
      status: 'VOID',
      actualRuns: null,
    });
  });

  it('enforces auth, FAN-only role, input validation, and match existence on POST /api/matches/:id/predictions', async () => {
    const matchId = await createTestMatch('validation', 3);

    // Unauthenticated
    const unauth = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      body: { innings: 1, over: 0, bucket: '6-10' },
    });
    assert.equal(unauth.status, 401);

    // ADMIN rejected
    const adminReject = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: adminToken,
      body: { innings: 1, over: 0, bucket: '6-10' },
    });
    assert.equal(adminReject.status, 403);

    // Invalid bucket
    const badBucket = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanAToken,
      body: { innings: 1, over: 0, bucket: '12+' },
    });
    assert.equal(badBucket.status, 400);

    // Invalid innings
    for (const badInnings of [0, 3, 1.5]) {
      const res = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token: fanAToken,
        body: { innings: badInnings, over: 0, bucket: '0-5' },
      });
      assert.equal(res.status, 400);
    }

    // Invalid over (negative, float, or >= maxOvers)
    for (const badOver of [-1, 1.2, 3, 20]) {
      const res = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token: fanAToken,
        body: { innings: 1, over: badOver, bucket: '0-5' },
      });
      assert.equal(res.status, 400);
    }

    // Nonexistent match
    const noMatch = await requestJson(
      baseUrl,
      `/api/matches/nonexistent_${testRunSuffix}/predictions`,
      {
        method: 'POST',
        token: fanAToken,
        body: { innings: 1, over: 0, bucket: '0-5' },
      }
    );
    assert.equal(noMatch.status, 404);

    // Valid FAN prediction succeeds
    const valid = await requestJson<{
      prediction: {
        id: string;
        innings: number;
        over: number;
        bucket: string;
        status: string;
        actualRuns: number | null;
        pointsAwarded: number;
      };
    }>(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanAToken,
      body: { innings: 1, over: 0, bucket: '6-10' },
    });
    assert.equal(valid.status, 201);
    assert.equal(valid.body.prediction.innings, 1);
    assert.equal(valid.body.prediction.over, 0);
    assert.equal(valid.body.prediction.bucket, '6-10');
    assert.equal(valid.body.prediction.status, 'PENDING');
    assert.equal(valid.body.prediction.actualRuns, null);
    assert.equal(valid.body.prediction.pointsAwarded, 0);

    // Duplicate prediction by same user rejected
    const dup = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanAToken,
      body: { innings: 1, over: 0, bucket: '11+' },
    });
    assert.equal(dup.status, 409);

    // Multi-innings isolation: same user can predict same over number in innings 2
    const inn2 = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanAToken,
      body: { innings: 2, over: 0, bucket: '0-5' },
    });
    assert.equal(inn2.status, 201);

    // GET /api/matches/:id/predictions returns the authenticated fan's persisted predictions
    const listPreds = await requestJson<{
      matchId: string;
      cycle: number;
      predictions: Array<{ innings: number; over: number; bucket: string }>;
    }>(baseUrl, `/api/matches/${matchId}/predictions`, {
      token: fanAToken,
    });
    assert.equal(listPreds.status, 200);
    assert.equal(listPreds.body.matchId, matchId);
    assert.equal(listPreds.body.predictions.length, 2);
  });

  it('locks overs once the first delivery is recorded and handles concurrent submissions safely', async () => {
    const matchId = await createTestMatch('locking', 5);

    // Two concurrent submissions from the same user for over 1 -> exactly 1 succeeds (201) and 1 fails (409)
    const [c1, c2] = await Promise.all([
      requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token: fanAToken,
        body: { innings: 1, over: 1, bucket: '6-10' },
      }),
      requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token: fanAToken,
        body: { innings: 1, over: 1, bucket: '6-10' },
      }),
    ]);
    const statuses = [c1.status, c2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    // First delivery (even an illegal WIDE) of over 0 locks over 0
    await recordBallTransaction(
      matchId,
      makeBallInput({ extraType: 'WIDE', extras: 1, runsScored: 0 })
    );

    const afterFirstWide = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanBToken,
      body: { innings: 1, over: 0, bucket: '0-5' },
    });
    assert.equal(afterFirstWide.status, 409);

    // Concurrent race between first ball of over 2 and prediction for over 2:
    // First finish over 0 (6 legal balls) and over 1 (6 legal balls) so next ball is 2.1
    for (let i = 0; i < 12; i++) {
      await recordBallTransaction(matchId, makeBallInput({ runsScored: 0 }));
    }

    const [racePred, raceBall] = await Promise.all([
      requestJson<{ prediction?: { id: string; createdAt: string } }>(
        baseUrl,
        `/api/matches/${matchId}/predictions`,
        {
          method: 'POST',
          token: fanCToken,
          body: { innings: 1, over: 2, bucket: '0-5' },
        }
      ),
      recordBallTransaction(matchId, makeBallInput({ runsScored: 1 })),
    ]);

    assert.equal(raceBall.ball.overNumber, 2);
    assert.equal(raceBall.ball.ballNumber, 1);

    if (racePred.status === 201) {
      // Prediction won the Match row lock BEFORE ball 2.1
      const predTime = new Date(racePred.body.prediction!.createdAt).getTime();
      const ballTime = new Date(raceBall.ball.createdAt).getTime();
      assert.ok(predTime <= ballTime, 'Accepted prediction must precede first ball of over 2');
    } else {
      // Ball 2.1 won the lock first, so prediction MUST be rejected with 409
      assert.equal(racePred.status, 409);
    }

    // Any prediction after ball 2.1 is guaranteed 409
    const postRacePred = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanBToken,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(postRacePred.status, 409);
  });

  it('scores completed overs (including wides/no-balls), prevents premature & double scoring, and ranks leaderboard deterministically', async () => {
    const matchId = await createTestMatch('scoring_lb', 3);

    // Empty leaderboard initially
    const emptyLb = await requestJson<{ leaderboard: unknown[] }>(
      baseUrl,
      `/api/matches/${matchId}/leaderboard`
    );
    assert.equal(emptyLb.status, 200);
    assert.deepEqual(emptyLb.body.leaderboard, []);

    // All three fans predict Innings 1 Over 0:
    // Fan A (Zoya): 6-10
    // Fan B (Aarav): 11+
    // Fan C (Meera): 0-5
    assert.equal(
      (
        await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
          method: 'POST',
          token: fanAToken,
          body: { innings: 1, over: 0, bucket: '6-10' },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
          method: 'POST',
          token: fanBToken,
          body: { innings: 1, over: 0, bucket: '11+' },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
          method: 'POST',
          token: fanCToken,
          body: { innings: 1, over: 0, bucket: '0-5' },
        })
      ).status,
      201
    );

    // Bowl 1 WIDE (+1), 1 NO_BALL + 4 off the bat (+5), and 5 legal dots (0 each) -> 5 legal balls, 6 runs total
    await recordBallTransaction(
      matchId,
      makeBallInput({ extraType: 'WIDE', extras: 1, runsScored: 0 })
    );
    await recordBallTransaction(
      matchId,
      makeBallInput({ extraType: 'NO_BALL', extras: 1, runsScored: 4 })
    );
    for (let i = 0; i < 5; i++) {
      await recordBallTransaction(matchId, makeBallInput({ runsScored: 0 }));
    }

    // Over 0 is NOT complete yet (5 legal balls) -> predictions must stay PENDING, leaderboard still empty
    const midPending = await prisma.prediction.findMany({
      where: { matchId },
    });
    assert.ok(midPending.every((p) => p.status === PredictionStatus.PENDING && p.pointsAwarded === 0));

    const midLb = await requestJson<{ leaderboard: unknown[] }>(
      baseUrl,
      `/api/matches/${matchId}/leaderboard`
    );
    assert.deepEqual(midLb.body.leaderboard, []);

    // 6th legal ball is a TWO -> total runs in Over 0 = 1 + 5 + 2 = 8 (bucket '6-10')
    await recordBallTransaction(matchId, makeBallInput({ runsScored: 2 }));

    const scoredOver0 = await prisma.prediction.findMany({
      where: { matchId, targetOver: 0 },
    });
    for (const p of scoredOver0) {
      assert.equal(p.status, PredictionStatus.SCORED);
      assert.equal(p.actualRuns, 8);
      assert.ok(p.resolvedAt !== null);
      if (p.userId === fanAId) assert.equal(p.pointsAwarded, 10); // Exact 6-10
      if (p.userId === fanBId) assert.equal(p.pointsAwarded, 3); // Adjacent 11+
      if (p.userId === fanCId) assert.equal(p.pointsAwarded, 3); // Adjacent 0-5
    }

    // Verify no double-scoring if resolution runs again on the already-scored match
    const matchRow = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    const cycleBalls = await prisma.ball.findMany({
      where: { matchId, cycle: matchRow.currentCycle },
      orderBy: { sequence: 'asc' },
    });
    const derivedAfter = deriveMatchStats(matchRow, cycleBalls);
    await prisma.$transaction((tx) =>
      resolvePredictionsInTransaction(tx, matchId, matchRow.currentCycle, derivedAfter, cycleBalls)
    );

    const afterReprocess = await prisma.prediction.findMany({ where: { matchId, targetOver: 0 } });
    assert.equal(afterReprocess.find((p) => p.userId === fanAId)?.pointsAwarded, 10);

    // Over 1: Fan B (Aarav) predicts 0-5, Fan C (Meera) predicts 11+, Fan A (Zoya) predicts 11+ (unscored yet)
    // Bowl 6 dots in Over 1 -> actualRuns = 0 ('0-5') -> Aarav gets +10 (total 13), Meera +0 (total 3), Zoya +0 (total 10)
    await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanBToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanCToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanAToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });

    // Also let Fan C predict Over 2 (11+) to test tie-breaking cleanly when Fan A and Fan B tie!
    // Actually let's test tie-breaker directly:
    // Currently after Over 1 dots:
    // Aarav (fanB): 13 pts (1 exact, 1 adj, 0 inc)
    // Zoya  (fanA): 10 pts (1 exact, 0 adj, 1 inc)
    // Meera (fanC):  3 pts (0 exact, 1 adj, 1 inc)
    for (let i = 0; i < 6; i++) {
      await recordBallTransaction(matchId, makeBallInput({ runsScored: 0 }));
    }

    // Now let Fan C predict Over 2 '11+' (exact 10 pts -> total 13 pts, 1 exact, 1 adj, 1 inc)
    // Aarav has 13 pts (1 exact, 1 adj, 0 inc) and displayName 'Aarav' < 'Meera' -> Aarav #1, Meera #2, Zoya #3!
    await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanCToken,
      body: { innings: 1, over: 2, bucket: '11+' },
    });
    for (let i = 0; i < 6; i++) {
      await recordBallTransaction(matchId, makeBallInput({ runsScored: 2 })); // 12 runs -> '11+'
    }

    const lbRes = await requestJson<{
      matchId: string;
      cycle: number;
      leaderboard: Array<{
        rank: number;
        userId: string;
        displayName: string;
        totalPoints: number;
        scoredPredictions: number;
        exactPredictions: number;
        adjacentPredictions: number;
        incorrectPredictions: number;
        email?: string;
        passwordHash?: string;
      }>;
    }>(baseUrl, `/api/matches/${matchId}/leaderboard`);

    assert.equal(lbRes.status, 200);
    assert.equal(lbRes.body.leaderboard.length, 3);
    assert.deepEqual(
      lbRes.body.leaderboard.map((e) => ({
        rank: e.rank,
        displayName: e.displayName,
        totalPoints: e.totalPoints,
        exact: e.exactPredictions,
        adj: e.adjacentPredictions,
        inc: e.incorrectPredictions,
      })),
      [
        { rank: 1, displayName: 'Aarav', totalPoints: 13, exact: 1, adj: 1, inc: 0 },
        { rank: 2, displayName: 'Meera', totalPoints: 13, exact: 1, adj: 1, inc: 1 },
        { rank: 3, displayName: 'Zoya', totalPoints: 10, exact: 1, adj: 0, inc: 1 },
      ]
    );
    assert.equal(lbRes.body.leaderboard[0]?.email, undefined);
    assert.equal(lbRes.body.leaderboard[0]?.passwordHash, undefined);
  });

  it('voids unplayed predictions when innings ends early, isolates cycles on rollover, and integrates cleanly with demo match', async () => {
    const matchId = await createTestMatch('early_end_rollover', 2);

    // Predict Innings 1 Over 1 AND Innings 2 Over 0
    await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanAToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanBToken,
      body: { innings: 2, over: 0, bucket: '0-5' },
    });

    // End Innings 1 in Over 0 via 10 wickets (wait: 10 wickets cannot occur in 6 legal balls? Sure they can! 6 legal wickets + 4 run-outs/stumpings on wides! Or 2 overs with 5 wickets each -> let's use 6 legal wickets + 4 run outs on wides!)
    for (let i = 0; i < 4; i++) {
      await recordBallTransaction(matchId, {
        batsmanName: `Batter ${i}`,
        bowlerName: 'Bowler',
        runsScored: 0,
        extras: 1,
        extraType: 'WIDE',
        isWicket: true,
        wicketType: 'STUMPED',
      });
    }
    for (let i = 0; i < 6; i++) {
      await recordBallTransaction(
        matchId,
        makeBallInput({ isWicket: true, wicketType: 'BOWLED' })
      );
    }

    // Innings 1 ended before Over 1 began -> Fan A's Innings 1 Over 1 prediction MUST be VOID (0 pts)
    const inn1Over1Pred = await prisma.prediction.findFirstOrThrow({
      where: { matchId, userId: fanAId, innings: 1, targetOver: 1 },
    });
    assert.equal(inn1Over1Pred.status, PredictionStatus.VOID);
    assert.equal(inn1Over1Pred.actualRuns, null);
    assert.equal(inn1Over1Pred.pointsAwarded, 0);
    assert.ok(inn1Over1Pred.resolvedAt !== null);

    // Submitting a new prediction for Innings 1 after Innings 1 ended must return 409
    const lateInn1 = await requestJson(baseUrl, `/api/matches/${matchId}/predictions`, {
      method: 'POST',
      token: fanCToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(lateInn1.status, 409);

    // Fan B's Innings 2 Over 0 prediction must still be PENDING
    const inn2Over0Pred = await prisma.prediction.findFirstOrThrow({
      where: { matchId, userId: fanBId, innings: 2, targetOver: 0 },
    });
    assert.equal(inn2Over0Pred.status, PredictionStatus.PENDING);

    // Complete Innings 2 chase in 1 over (target = 5, bowl 5 dots + 1 six -> 6 runs, 6 legal balls -> Fan B predicted '0-5', actual 6 -> adjacent 3 pts, match COMPLETED)
    for (let i = 0; i < 5; i++) {
      await recordBallTransaction(matchId, makeBallInput({ runsScored: 0 }));
    }
    let publishedSeq = 0;
    const unsub = matchEventBus.subscribeMatch(matchId, (ev) => {
      publishedSeq = ev.seq;
    });
    const lastInn2Ball = await recordBallTransaction(matchId, makeBallInput({ runsScored: 6 }));
    unsub();

    assert.equal(publishedSeq, lastInn2Ball.ball.seq);
    assert.equal(lastInn2Ball.match.status, MatchStatus.COMPLETED);

    const scoredFanB = await prisma.prediction.findUniqueOrThrow({ where: { id: inn2Over0Pred.id } });
    assert.equal(scoredFanB.status, PredictionStatus.SCORED);
    assert.equal(scoredFanB.actualRuns, 6);
    assert.equal(scoredFanB.pointsAwarded, 3);

    // Roll over to Cycle 2 -> Cycle 1 leaderboard does NOT leak into Cycle 2 leaderboard, and sequences stay monotonic
    const cycle2Ball = await recordBallTransaction(matchId, makeBallInput({ runsScored: 1 }), {
      resetIfCompleted: true,
    });
    assert.equal(cycle2Ball.match.currentCycle, 2);
    assert.equal(cycle2Ball.ball.seq, lastInn2Ball.ball.seq + 1);

    const cycle2Lb = await requestJson<{ cycle: number; leaderboard: unknown[] }>(
      baseUrl,
      `/api/matches/${matchId}/leaderboard`
    );
    assert.equal(cycle2Lb.status, 200);
    assert.equal(cycle2Lb.body.cycle, 2);
    assert.deepEqual(cycle2Lb.body.leaderboard, []);

    // Demo match accepts prediction for unstarted future over (innings 2, over 19) without affecting demo balls
    const demoPredRes = await requestJson<{ prediction: { id: string } }>(
      baseUrl,
      `/api/matches/${DEMO_MATCH_ID}/predictions`,
      {
        method: 'POST',
        token: fanAToken,
        body: { innings: 2, over: 19, bucket: '6-10' },
      }
    );
    assert.equal(demoPredRes.status, 201);
    createdPredictionIds.push(demoPredRes.body.prediction.id);
  });
});
