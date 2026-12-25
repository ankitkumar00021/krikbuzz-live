import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { MatchFormat, MatchStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { WebSocket, type WebSocketServer } from 'ws';
import { createApp } from '../src/app';
import { disconnectDatabase, prisma } from '../src/config/prisma';
import { matchEventBus, type BallBroadcastEvent } from '../src/events/matchEventBus';
import { DEMO_MATCH_ID, recordBallTransaction } from '../src/services/match.service';
import { flushPendingCommentaryTasks } from '../src/services/ai/commentary.service';
import { startDemoSimulator, stopDemoSimulator } from '../src/services/simulator.service';
import { attachWebSocketServer, closeWebSocketServer } from '../src/ws';

interface WsEventMessage {
  type: 'ball' | 'commentary' | 'chat' | 'error';
  matchId?: string;
  seq?: number;
  ball?: {
    seq: number;
    sequence: number;
    matchId: string;
    innings: number;
    overLabel: string;
  };
  commentary?: string;
  code?: string;
  message?: string;
}

function connectWs(url: string): Promise<{
  ws: WebSocket;
  messages: WsEventMessage[];
  ballMessages: WsEventMessage[];
  waitForMessages: (count: number, timeoutMs?: number) => Promise<WsEventMessage[]>;
  waitForBalls: (count: number, timeoutMs?: number) => Promise<WsEventMessage[]>;
  waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: WsEventMessage[] = [];
    const ballMessages: WsEventMessage[] = [];
    const waiters: Array<() => void> = [];
    let closedInfo: { code: number; reason: string } | null = null;
    const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as WsEventMessage;
      messages.push(parsed);
      if (parsed.type === 'ball') {
        ballMessages.push(parsed);
      }
      for (const notify of [...waiters]) {
        notify();
      }
    });

    ws.on('close', (code, reason) => {
      closedInfo = { code, reason: reason.toString() };
      for (const notify of closeWaiters.splice(0)) {
        notify(closedInfo);
      }
    });

    const waitForBucket = (
      bucket: WsEventMessage[],
      count: number,
      timeoutMs = 5000
    ): Promise<WsEventMessage[]> => {
      if (bucket.length >= count) {
        return Promise.resolve(bucket.slice(0, count));
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(
            new Error(
              `Timed out waiting for ${count} WS messages (received ${bucket.length})`
            )
          );
        }, timeoutMs);

        const check = () => {
          if (bucket.length >= count) {
            clearTimeout(timer);
            const idx = waiters.indexOf(check);
            if (idx !== -1) waiters.splice(idx, 1);
            res(bucket.slice(0, count));
          }
        };
        waiters.push(check);
      });
    };

    const waitForMessages = (count: number, timeoutMs = 5000) =>
      waitForBucket(messages, count, timeoutMs);
    const waitForBalls = (count: number, timeoutMs = 5000) =>
      waitForBucket(ballMessages, count, timeoutMs);

    const waitForClose = (timeoutMs = 5000): Promise<{ code: number; reason: string }> => {
      if (closedInfo) {
        return Promise.resolve(closedInfo);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error('Timed out waiting for WS close'));
        }, timeoutMs);
        closeWaiters.push((info) => {
          clearTimeout(timer);
          res(info);
        });
      });
    };

    ws.once('open', () =>
      resolve({ ws, messages, ballMessages, waitForMessages, waitForBalls, waitForClose })
    );
    ws.once('error', (err) => reject(err));
  });
}

function makeDotBall(batter = 'Test Batter', bowler = 'Test Bowler') {
  return {
    batsmanName: batter,
    bowlerName: bowler,
    runsScored: 0,
    extras: 0,
    extraType: 'NONE' as const,
    isWicket: false,
    wicketType: 'NONE' as const,
  };
}

describe('Phase 3 WebSocket Infrastructure Tests', () => {
  const testRunSuffix = crypto.randomBytes(5).toString('hex');
  const createdMatchIds: string[] = [];
  const createdUserIds: string[] = [];

  let server: http.Server;
  let wss: WebSocketServer;
  let httpBaseUrl = '';
  let wsBaseUrl = '';
  let adminToken = '';

  async function createTestMatch(suffix: string, maxOvers = 20): Promise<string> {
    const id = `__test_ws_${suffix}_${testRunSuffix}`;
    await prisma.match.create({
      data: {
        id,
        title: `WS Test Match ${suffix}`,
        format: MatchFormat.T20,
        status: MatchStatus.LIVE,
        teamAName: 'WS Alpha',
        teamAShort: 'WSA',
        teamBName: 'WS Beta',
        teamBShort: 'WSB',
        scheduledAt: new Date(),
        maxOvers,
        currentInnings: 1,
        battingTeam: 'WSA',
      },
    });
    createdMatchIds.push(id);
    return id;
  }

  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    wss = attachWebSocketServer(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind WS test server');
    }
    httpBaseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;

    const passwordHash = await bcrypt.hash('WsAdmin#1234', 10);
    const adminUser = await prisma.user.create({
      data: {
        email: `__test_ws_admin_${testRunSuffix}@krikbuzz.local`,
        username: `__test_ws_admin_${testRunSuffix}`,
        passwordHash,
        role: UserRole.ADMIN,
      },
    });
    createdUserIds.push(adminUser.id);

    const loginRes = await fetch(`${httpBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminUser.email, password: 'WsAdmin#1234' }),
    });
    const loginJson = (await loginRes.json()) as { token: string };
    adminToken = loginJson.token;
  });

  after(async () => {
    stopDemoSimulator();
    await flushPendingCommentaryTasks();
    await closeWebSocketServer(wss);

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

  it('accepts valid subscriptions and rejects invalid matchIds and invalid since values', async () => {
    const demoClient = await connectWs(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}`);
    assert.equal(demoClient.ws.readyState, WebSocket.OPEN);
    demoClient.ws.close();
    await demoClient.waitForClose();

    // Missing matchId
    const missingIdClient = await connectWs(`${wsBaseUrl}?since=0`);
    const missingMsgs = await missingIdClient.waitForMessages(1);
    assert.equal(missingMsgs[0]?.type, 'error');
    assert.equal(missingMsgs[0]?.code, 'INVALID_SUBSCRIPTION');
    const missingClose = await missingIdClient.waitForClose();
    assert.equal(missingClose.code, 4000);

    // Nonexistent matchId
    const unknownClient = await connectWs(`${wsBaseUrl}?matchId=nonexistent_match_${testRunSuffix}`);
    const unknownMsgs = await unknownClient.waitForMessages(1);
    assert.equal(unknownMsgs[0]?.type, 'error');
    assert.equal(unknownMsgs[0]?.code, 'MATCH_NOT_FOUND');
    const unknownClose = await unknownClient.waitForClose();
    assert.equal(unknownClose.code, 4004);

    // Invalid since values (empty, negative, float, non-numeric)
    for (const badSince of ['', '-1', '1.5', 'abc']) {
      const badClient = await connectWs(
        `${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=${encodeURIComponent(badSince)}`
      );
      const msgs = await badClient.waitForMessages(1);
      assert.equal(msgs[0]?.type, 'error');
      assert.equal(msgs[0]?.code, 'INVALID_SUBSCRIPTION');
      const closeInfo = await badClient.waitForClose();
      assert.equal(closeInfo.code, 4000);
    }
  });

  it('replays historical balls with seq > since in ascending order and broadcasts live balls with exact contract', async () => {
    const matchId = await createTestMatch('replay_live');

    for (let i = 0; i < 4; i++) {
      await recordBallTransaction(matchId, makeDotBall());
    }

    const client = await connectWs(`${wsBaseUrl}?matchId=${matchId}&since=2`);
    const replayed = await client.waitForBalls(2);
    assert.deepEqual(
      replayed.map((m) => m.seq),
      [3, 4]
    );
    assert.equal(replayed[0]?.type, 'ball');
    assert.equal(replayed[0]?.matchId, matchId);
    assert.equal(replayed[0]?.ball?.seq, 3);
    assert.equal(replayed[0]?.ball?.sequence, 3);

    // Persist a new ball and verify live broadcast arrives
    await recordBallTransaction(matchId, {
      ...makeDotBall(),
      runsScored: 6,
    });

    const allThree = await client.waitForBalls(3);
    assert.equal(allThree[2]?.seq, 5);
    assert.equal(allThree[2]?.ball?.seq, 5);

    // Failed transaction must never broadcast
    let emitted = false;
    const unsub = matchEventBus.subscribeMatch(matchId, () => {
      emitted = true;
    });
    await assert.rejects(() =>
      recordBallTransaction(matchId, {
        ...makeDotBall(),
        runsScored: 1,
        extraType: 'WIDE',
        extras: 1,
      })
    );
    assert.equal(emitted, false);
    unsub();

    client.ws.close();
    await client.waitForClose();
  });

  it('handles replay-to-live race condition under concurrent ball creation without gaps or duplicates', async () => {
    const matchId = await createTestMatch('race_handoff');

    // Seed 5 initial balls
    for (let i = 0; i < 5; i++) {
      await recordBallTransaction(matchId, makeDotBall());
    }

    // Simultaneously connect 6 clients (with since=0 and since=2) while creating 10 concurrent balls
    const clientPromises = [
      connectWs(`${wsBaseUrl}?matchId=${matchId}&since=0`),
      connectWs(`${wsBaseUrl}?matchId=${matchId}&since=0`),
      connectWs(`${wsBaseUrl}?matchId=${matchId}&since=2`),
      connectWs(`${wsBaseUrl}?matchId=${matchId}&since=2`),
      connectWs(`${wsBaseUrl}?matchId=${matchId}&since=4`),
      connectWs(`${wsBaseUrl}?matchId=${matchId}&since=5`),
    ];

    const writePromises = Array.from({ length: 10 }, (_, idx) =>
      recordBallTransaction(matchId, {
        ...makeDotBall(`Batter ${idx}`, 'Bowler Race'),
        runsScored: idx % 4,
      })
    );

    const [clients] = await Promise.all([
      Promise.all(clientPromises),
      Promise.all(writePromises),
    ]);

    const expectedRanges = [
      Array.from({ length: 15 }, (_, i) => i + 1),
      Array.from({ length: 15 }, (_, i) => i + 1),
      Array.from({ length: 13 }, (_, i) => i + 3),
      Array.from({ length: 13 }, (_, i) => i + 3),
      Array.from({ length: 11 }, (_, i) => i + 5),
      Array.from({ length: 10 }, (_, i) => i + 6),
    ];

    for (let i = 0; i < clients.length; i++) {
      const client = clients[i]!;
      const expected = expectedRanges[i]!;
      const msgs = await client.waitForBalls(expected.length, 8000);
      // Small grace wait to ensure no duplicate trailing events arrive
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(client.ballMessages.length, expected.length, `Client ${i} count mismatch`);
      assert.deepEqual(
        msgs.map((m) => m.seq),
        expected,
        `Client ${i} sequence mismatch`
      );
      client.ws.close();
      await client.waitForClose();
    }
  });

  it('isolates matches, supports client disconnect/reconnect without gaps, and prevents duplicate events', async () => {
    const matchA = await createTestMatch('iso_a');
    const matchB = await createTestMatch('iso_b');

    const clientA1 = await connectWs(`${wsBaseUrl}?matchId=${matchA}&since=0`);
    const clientA2 = await connectWs(`${wsBaseUrl}?matchId=${matchA}&since=0`);
    const clientB1 = await connectWs(`${wsBaseUrl}?matchId=${matchB}&since=0`);

    await recordBallTransaction(matchA, makeDotBall());
    await recordBallTransaction(matchA, makeDotBall());
    await recordBallTransaction(matchB, makeDotBall());

    await clientA1.waitForBalls(2);
    await clientA2.waitForBalls(2);
    await clientB1.waitForBalls(1);

    assert.deepEqual(
      clientA1.ballMessages.map((m) => m.seq),
      [1, 2]
    );
    assert.deepEqual(
      clientB1.ballMessages.map((m) => m.seq),
      [1]
    );

    // Disconnect clientA2; remaining clientA1 still receives ball 3
    clientA2.ws.close();
    await clientA2.waitForClose();

    await recordBallTransaction(matchA, makeDotBall());
    await clientA1.waitForBalls(3);
    assert.deepEqual(
      clientA1.ballMessages.map((m) => m.seq),
      [1, 2, 3]
    );

    // Ball 4 persists while clientA2 is offline, then clientA2 reconnects with since=2
    await recordBallTransaction(matchA, makeDotBall());
    const reconnectedA2 = await connectWs(`${wsBaseUrl}?matchId=${matchA}&since=2`);
    const missedMsgs = await reconnectedA2.waitForBalls(2);
    assert.deepEqual(
      missedMsgs.map((m) => m.seq),
      [3, 4]
    );

    // Live ball 5 arrives after reconnect
    await recordBallTransaction(matchA, makeDotBall());
    const afterLive = await reconnectedA2.waitForBalls(3);
    assert.deepEqual(
      afterLive.map((m) => m.seq),
      [3, 4, 5]
    );

    // Injecting a duplicate event directly on eventBus must be deduplicated
    const dupEvent: BallBroadcastEvent = {
      type: 'ball',
      matchId: matchA,
      seq: 5,
      ball: afterLive[2]!.ball as BallBroadcastEvent['ball'],
    };
    matchEventBus.publishBall(dupEvent);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(reconnectedA2.ballMessages.length, 3);

    clientA1.ws.close();
    reconnectedA2.ws.close();
    clientB1.ws.close();
    await Promise.all([
      clientA1.waitForClose(),
      reconnectedA2.waitForClose(),
      clientB1.waitForClose(),
    ]);
  });

  it('broadcasts manual admin simulation events, automatic demo simulator events, and cycle rollover replay', async () => {
    const matchId = await createTestMatch('rollover', 1);
    const client = await connectWs(`${wsBaseUrl}?matchId=${matchId}&since=0`);

    // 1. Admin manual simulation endpoint broadcasts 6 legal balls (finishes innings 1)
    const simRes1 = await fetch(`${httpBaseUrl}/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ outcome: 'TWO', count: 6 }),
    });
    assert.equal(simRes1.status, 201);

    // 2. Chase target (13 runs) in innings 2 with 3 sixes -> COMPLETED
    const simRes2 = await fetch(`${httpBaseUrl}/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ outcome: 'SIX', count: 3 }),
    });
    assert.equal(simRes2.status, 201);

    // 3. Cycle rollover continues monotonic sequence (seq 10)
    const simRes3 = await fetch(`${httpBaseUrl}/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ outcome: 'FOUR', resetIfCompleted: true }),
    });
    assert.equal(simRes3.status, 201);

    const liveMsgs = await client.waitForBalls(10);
    assert.deepEqual(
      liveMsgs.map((m) => m.seq),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    client.ws.close();
    await client.waitForClose();

    // Reconnecting after rollover with since=0 replays all historical balls monotonically
    const replayClient = await connectWs(`${wsBaseUrl}?matchId=${matchId}&since=0`);
    const replayedAfterRollover = await replayClient.waitForBalls(10);
    assert.deepEqual(
      replayedAfterRollover.map((m) => m.seq),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    replayClient.ws.close();
    await replayClient.waitForClose();

    // Demo simulator broadcasts live balls on match 'demo'
    const demoRes = await fetch(`${httpBaseUrl}/api/matches/${DEMO_MATCH_ID}/balls?since=0`);
    const demoJson = (await demoRes.json()) as { balls: Array<{ seq: number }> };
    const lastDemoSeq = demoJson.balls[demoJson.balls.length - 1]?.seq ?? 0;

    const demoClient = await connectWs(
      `${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=${lastDemoSeq}`
    );
    await startDemoSimulator(350);
    const demoMsgs = await demoClient.waitForBalls(2, 4000);
    stopDemoSimulator();

    assert.ok(demoMsgs.length >= 2);
    assert.equal(demoMsgs[0]!.seq, lastDemoSeq + 1);
    assert.equal(demoMsgs[1]!.seq, lastDemoSeq + 2);

    demoClient.ws.close();
    await demoClient.waitForClose();
  });

  it('terminates stale connections on missed heartbeat pong and protects healthy clients from slow/failing clients', async () => {
    const matchId = await createTestMatch('reliability');

    // Dedicated isolated HTTP + WS server with fast heartbeat & tiny backpressure threshold
    const isolatedApp = createApp();
    const isolatedServer = http.createServer(isolatedApp);
    const isolatedWss = attachWebSocketServer(isolatedServer, {
      heartbeatIntervalMs: 60,
      maxBufferedBytes: 50,
    });

    await new Promise<void>((resolve) => {
      isolatedServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = isolatedServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind isolated WS server');
    }
    const isolatedWsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    try {
      // 1. Stale client with autoPong disabled must be terminated after missed pong
      const staleWs = new WebSocket(`${isolatedWsUrl}?matchId=${matchId}&since=0`, {
        autoPong: false,
      });
      await new Promise<void>((resolve, reject) => {
        staleWs.once('open', () => resolve());
        staleWs.once('error', reject);
      });

      const staleClosed = await new Promise<{ code: number }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Stale client was not terminated')), 3000);
        staleWs.once('close', (code) => {
          clearTimeout(timer);
          resolve({ code });
        });
      });
      assert.equal(staleClosed.code, 1006);

      // 2. Slow/backpressured client alongside a healthy client: healthy client still gets all balls
      const healthyClient = await connectWs(`${isolatedWsUrl}?matchId=${matchId}&since=0`);
      const slowClient = await connectWs(`${isolatedWsUrl}?matchId=${matchId}&since=0`);

      // Simulate a failing/disconnected client during broadcast
      slowClient.ws.terminate();
      await slowClient.waitForClose();

      await recordBallTransaction(matchId, makeDotBall());
      await recordBallTransaction(matchId, makeDotBall());

      const healthyMsgs = await healthyClient.waitForBalls(2);
      assert.deepEqual(
        healthyMsgs.map((m) => m.seq),
        [1, 2]
      );

      healthyClient.ws.close();
      await healthyClient.waitForClose();
    } finally {
      await closeWebSocketServer(isolatedWss);
      await new Promise<void>((resolve, reject) => {
        isolatedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
