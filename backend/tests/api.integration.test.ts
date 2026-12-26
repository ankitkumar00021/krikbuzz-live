import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { MatchFormat, MatchStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createApp } from '../src/app';
import { disconnectDatabase, prisma } from '../src/config/prisma';
import { DEMO_MATCH_ID, recordBallTransaction } from '../src/services/match.service';
import { flushPendingCommentaryTasks } from '../src/services/ai/commentary.service';
import {
  isDemoSimulatorRunning,
  startDemoSimulator,
  stopDemoSimulator,
} from '../src/services/simulator.service';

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

describe('Phase 2 Core Backend Integration Tests', () => {
  let server: http.Server;
  let baseUrl = '';

  const testRunSuffix = crypto.randomBytes(5).toString('hex');
  const createdUserIds: string[] = [];
  const createdMatchIds: string[] = [];

  let fanToken = '';
  let adminToken = '';

  before(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind ephemeral test server');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;

    // Create an isolated test ADMIN user directly in DB to verify RBAC
    const adminPasswordHash = await bcrypt.hash('AdminPass#1234', 10);
    const adminUser = await prisma.user.create({
      data: {
        email: `__test_admin_${testRunSuffix}@krikbuzz.local`,
        username: `__test_admin_${testRunSuffix}`,
        passwordHash: adminPasswordHash,
        displayName: 'Test Admin',
        role: UserRole.ADMIN,
      },
    });
    createdUserIds.push(adminUser.id);

    const loginRes = await requestJson<{ token: string; user: { role: string } }>(
      baseUrl,
      '/api/auth/login',
      {
        method: 'POST',
        body: {
          email: adminUser.email,
          password: 'AdminPass#1234',
        },
      }
    );
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.role, 'ADMIN');
    adminToken = loginRes.body.token;
  });

  after(async () => {
    stopDemoSimulator();
    await flushPendingCommentaryTasks();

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

  it('registers a FAN user, rejects duplicate emails, rejects role escalation, and logs in', async () => {
    const fanEmail = `__test_fan_${testRunSuffix}@krikbuzz.local`;

    // Privilege escalation attempt must be rejected
    const escalationRes = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: `__test_esc_${testRunSuffix}@krikbuzz.local`,
        password: 'Password123!',
        role: 'ADMIN',
      },
    });
    assert.equal(escalationRes.status, 403);

    // Invalid Zod payload rejected
    const invalidRes = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'not-an-email',
        password: '123',
      },
    });
    assert.equal(invalidRes.status, 400);

    // Valid signup creates FAN user and returns token + sanitized user
    const signupRes = await requestJson<{
      token: string;
      user: {
        id: string;
        email: string;
        username: string;
        displayName: string | null;
        role: string;
        passwordHash?: string;
      };
    }>(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: fanEmail,
        password: 'FanPassword123!',
        name: 'Cricket Fan',
      },
    });
    assert.equal(signupRes.status, 201);
    assert.ok(signupRes.body.token.length > 20);
    assert.equal(signupRes.body.user.email, fanEmail);
    assert.equal(signupRes.body.user.role, 'FAN');
    assert.equal(signupRes.body.user.displayName, 'Cricket Fan');
    assert.equal(signupRes.body.user.passwordHash, undefined);
    createdUserIds.push(signupRes.body.user.id);

    // Duplicate email rejected with 409
    const dupRes = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: fanEmail,
        password: 'FanPassword123!',
      },
    });
    assert.equal(dupRes.status, 409);

    // Login fails with wrong password
    const badLogin = await requestJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        email: fanEmail,
        password: 'WrongPassword!',
      },
    });
    assert.equal(badLogin.status, 401);

    // Login succeeds with valid password
    const loginRes = await requestJson<{ token: string; user: { id: string; role: string } }>(
      baseUrl,
      '/api/auth/login',
      {
        method: 'POST',
        body: {
          email: fanEmail,
          password: 'FanPassword123!',
        },
      }
    );
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.id, signupRes.body.user.id);
    assert.equal(loginRes.body.user.role, 'FAN');
    fanToken = loginRes.body.token;

    // GET /api/auth/me verifies JWT against PostgreSQL and returns public profile
    const meRes = await requestJson<{ user: { id: string; email: string; role: string; passwordHash?: string } }>(
      baseUrl,
      '/api/auth/me',
      { token: fanToken }
    );
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.id, signupRes.body.user.id);
    assert.equal(meRes.body.user.email, fanEmail);
    assert.equal(meRes.body.user.role, 'FAN');
    assert.equal(meRes.body.user.passwordHash, undefined);
  });

  it('enforces JWT auth and ADMIN role authorization on POST /api/matches/:id/simulate', async () => {
    const unauthRes = await requestJson(baseUrl, `/api/matches/${DEMO_MATCH_ID}/simulate`, {
      method: 'POST',
      body: { outcome: 'DOT' },
    });
    assert.equal(unauthRes.status, 401);

    const invalidTokenRes = await requestJson(baseUrl, `/api/matches/${DEMO_MATCH_ID}/simulate`, {
      method: 'POST',
      token: 'not.a.valid.jwt',
      body: { outcome: 'DOT' },
    });
    assert.equal(invalidTokenRes.status, 401);

    const fanRes = await requestJson(baseUrl, `/api/matches/${DEMO_MATCH_ID}/simulate`, {
      method: 'POST',
      token: fanToken,
      body: { outcome: 'DOT' },
    });
    assert.equal(fanRes.status, 403);
  });

  it('persists deliveries transactionally, prevents duplicate sequences, handles extras/overs/innings, and filters since=<seq>', async () => {
    const matchId = `__test_match_${testRunSuffix}`;
    await prisma.match.create({
      data: {
        id: matchId,
        title: 'Integration Test 1-Over Match',
        format: MatchFormat.T20,
        status: MatchStatus.UPCOMING,
        teamAName: 'Test Alpha',
        teamAShort: 'TAL',
        teamBName: 'Test Beta',
        teamBShort: 'TBT',
        scheduledAt: new Date(),
        maxOvers: 1,
        currentInnings: 1,
        battingTeam: 'TAL',
      },
    });
    createdMatchIds.push(matchId);

    // 1. Wide (illegal, +1 run, overs stay 0.0)
    const wideRes = await requestJson(baseUrl, `/api/matches/${matchId}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { outcome: 'WIDE' },
    });
    assert.equal(wideRes.status, 201);
    assert.equal(wideRes.body.latestBall.seq, 1);
    assert.equal(wideRes.body.latestBall.isLegalDelivery, false);
    assert.equal(wideRes.body.match.teamA.score, 1);
    assert.equal(wideRes.body.match.teamA.legalBalls, 0);
    assert.equal(wideRes.body.match.teamA.overs, '0.0');

    // 2. No-ball + Four off the bat (illegal, +5 runs, overs still 0.0)
    const nbFourRes = await requestJson(baseUrl, `/api/matches/${matchId}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: {
        runsScored: 4,
        extras: 1,
        extraType: 'NO_BALL',
        isWicket: false,
      },
    });
    assert.equal(nbFourRes.status, 201);
    assert.equal(nbFourRes.body.latestBall.seq, 2);
    assert.equal(nbFourRes.body.latestBall.isBoundary, true);
    assert.equal(nbFourRes.body.match.teamA.score, 6);
    assert.equal(nbFourRes.body.match.teamA.legalBalls, 0);

    // 3. Concurrent delivery persistence (5 legal balls in parallel -> must allocate unique seq 3..7)
    const concurrentResults = await Promise.all([
      recordBallTransaction(matchId, {
        batsmanName: 'Batter 1',
        bowlerName: 'Bowler 1',
        runsScored: 1,
        extras: 0,
        extraType: 'NONE',
        isWicket: false,
        wicketType: 'NONE',
      }),
      recordBallTransaction(matchId, {
        batsmanName: 'Batter 1',
        bowlerName: 'Bowler 1',
        runsScored: 4,
        extras: 0,
        extraType: 'NONE',
        isWicket: false,
        wicketType: 'NONE',
      }),
      recordBallTransaction(matchId, {
        batsmanName: 'Batter 1',
        bowlerName: 'Bowler 1',
        runsScored: 0,
        extras: 2,
        extraType: 'BYE',
        isWicket: false,
        wicketType: 'NONE',
      }),
      recordBallTransaction(matchId, {
        batsmanName: 'Batter 1',
        bowlerName: 'Bowler 1',
        runsScored: 0,
        extras: 1,
        extraType: 'LEG_BYE',
        isWicket: false,
        wicketType: 'NONE',
      }),
      recordBallTransaction(matchId, {
        batsmanName: 'Batter 1',
        bowlerName: 'Bowler 1',
        runsScored: 0,
        extras: 0,
        extraType: 'NONE',
        isWicket: true,
        wicketType: 'BOWLED',
      }),
    ]);

    const seqs = concurrentResults.map((r) => r.ball.seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, [3, 4, 5, 6, 7]);

    // 6th legal ball finishes innings 1 (1-over match) -> INNINGS_BREAK
    const sixthLegal = await requestJson(baseUrl, `/api/matches/${matchId}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { outcome: 'SIX' },
    });
    assert.equal(sixthLegal.status, 201);
    assert.equal(sixthLegal.body.latestBall.seq, 8);
    assert.equal(sixthLegal.body.match.status, 'INNINGS_BREAK');
    assert.equal(sixthLegal.body.match.currentInnings, 2);
    assert.equal(sixthLegal.body.match.teamA.legalBalls, 6);
    assert.equal(sixthLegal.body.match.teamA.overs, '1.0');
    assert.equal(sixthLegal.body.match.teamA.score, 20); // 1+5+1+4+2+1+0+6
    assert.equal(sixthLegal.body.match.teamA.wickets, 1);
    assert.equal(sixthLegal.body.match.targetRuns, 21);

    // Check GET /api/matches/:id/balls?since=5 returns seq 6, 7, 8 ascending
    const sinceRes = await requestJson<{
      matchId: string;
      since: number;
      balls: Array<{ seq: number }>;
    }>(baseUrl, `/api/matches/${matchId}/balls?since=5`);
    assert.equal(sinceRes.status, 200);
    assert.deepEqual(
      sinceRes.body.balls.map((b) => b.seq),
      [6, 7, 8]
    );

    // Invalid since query params (including empty ?since=) must return 400
    for (const badSince of ['', 'abc', '-1', '1.5']) {
      const badSinceRes = await requestJson(
        baseUrl,
        `/api/matches/${matchId}/balls?since=${encodeURIComponent(badSince)}`
      );
      assert.equal(badSinceRes.status, 400, `Expected 400 for since=${JSON.stringify(badSince)}`);
    }

    // Simulate innings 2 chase completion (4 consecutive sixes -> 24 >= 21)
    await requestJson(baseUrl, `/api/matches/${matchId}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { outcome: 'SIX', count: 4 },
    });

    const matchAfterChase = await requestJson<{ match: any }>(baseUrl, `/api/matches/${matchId}`);
    assert.equal(matchAfterChase.status, 200);
    assert.equal(matchAfterChase.body.match.status, 'COMPLETED');
    assert.equal(matchAfterChase.body.match.winnerTeam, 'TBT');
    assert.equal(matchAfterChase.body.match.teamB.score, 24);

    // Further simulation without resetIfCompleted returns 409
    const afterCompleteRes = await requestJson(baseUrl, `/api/matches/${matchId}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { outcome: 'DOT' },
    });
    assert.equal(afterCompleteRes.status, 409);

    // Rollover with resetIfCompleted preserves old balls & continues monotonic sequence (seq = 13)
    const rolloverRes = await requestJson(baseUrl, `/api/matches/${matchId}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { outcome: 'FOUR', resetIfCompleted: true },
    });
    assert.equal(rolloverRes.status, 201);
    assert.equal(rolloverRes.body.latestBall.seq, 13);
    assert.equal(rolloverRes.body.match.currentCycle, 2);
    assert.equal(rolloverRes.body.match.teamA.score, 4);
  });

  it('serves GET /api/matches with mandatory demo match and runs singleton demo simulator cleanly', async () => {
    const matchesRes = await requestJson<{ matches: Array<{ id: string }> }>(
      baseUrl,
      '/api/matches'
    );
    assert.equal(matchesRes.status, 200);
    assert.ok(matchesRes.body.matches.some((m) => m.id === DEMO_MATCH_ID));

    const beforeBalls = await requestJson<{ balls: Array<{ seq: number }> }>(
      baseUrl,
      `/api/matches/${DEMO_MATCH_ID}/balls?since=0`
    );
    const maxSeqBefore =
      beforeBalls.body.balls[beforeBalls.body.balls.length - 1]?.seq ?? 0;

    // Starting twice must prevent multiple simulator loops
    const startedFirst = await startDemoSimulator(400);
    const startedSecond = await startDemoSimulator(400);
    assert.equal(startedFirst, true);
    assert.equal(startedSecond, false);
    assert.equal(isDemoSimulatorRunning(), true);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    stopDemoSimulator();
    assert.equal(isDemoSimulatorRunning(), false);

    const afterBalls = await requestJson<{ balls: Array<{ seq: number }> }>(
      baseUrl,
      `/api/matches/${DEMO_MATCH_ID}/balls?since=${maxSeqBefore}`
    );
    assert.equal(afterBalls.status, 200);
    assert.ok(
      afterBalls.body.balls.length >= 2,
      `Expected >= 2 simulated balls, got ${afterBalls.body.balls.length}`
    );

    for (let i = 1; i < afterBalls.body.balls.length; i++) {
      const prev = afterBalls.body.balls[i - 1]!;
      const curr = afterBalls.body.balls[i]!;
      assert.ok(curr.seq > prev.seq, 'Simulator ball sequences must strictly increase');
    }
  });
});
