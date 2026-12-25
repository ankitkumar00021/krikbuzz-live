import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { after, before, describe, it } from 'node:test';
import { MatchFormat, MatchStatus } from '@prisma/client';
import { WebSocket, type WebSocketServer } from 'ws';
import { createApp } from '../src/app';
import { disconnectDatabase, prisma } from '../src/config/prisma';
import { matchEventBus } from '../src/events/matchEventBus';
import { recordBallTransaction } from '../src/services/match.service';
import { flushPendingCommentaryTasks } from '../src/services/ai/commentary.service';
import { attachWebSocketServer, closeWebSocketServer } from '../src/ws';

interface ClientTracker {
  ws: WebSocket;
  receivedSeqs: number[];
  receivedTimestamps: Map<number, number>;
  waitForTotal: (count: number, timeoutMs?: number) => Promise<void>;
  closeAndWait: () => Promise<void>;
}

function createPerfClient(url: string): Promise<ClientTracker> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const receivedSeqs: number[] = [];
    const receivedTimestamps = new Map<number, number>();
    const waiters: Array<() => void> = [];
    let closed = false;
    const closeResolvers: Array<() => void> = [];

    ws.on('message', (data) => {
      const now = performance.now();
      const parsed = JSON.parse(data.toString()) as { type: string; seq?: number };
      if (parsed.type === 'ball' && typeof parsed.seq === 'number') {
        receivedSeqs.push(parsed.seq);
        receivedTimestamps.set(parsed.seq, now);
        for (const notify of [...waiters]) {
          notify();
        }
      }
    });

    ws.on('close', () => {
      closed = true;
      for (const r of closeResolvers.splice(0)) {
        r();
      }
    });

    const waitForTotal = (count: number, timeoutMs = 10_000): Promise<void> => {
      if (receivedSeqs.length >= count) {
        return Promise.resolve();
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(
            new Error(`Perf client timed out: got ${receivedSeqs.length}/${count} balls`)
          );
        }, timeoutMs);
        const check = () => {
          if (receivedSeqs.length >= count) {
            clearTimeout(timer);
            const idx = waiters.indexOf(check);
            if (idx !== -1) waiters.splice(idx, 1);
            res();
          }
        };
        waiters.push(check);
      });
    };

    const closeAndWait = (): Promise<void> => {
      if (closed) return Promise.resolve();
      return new Promise((res) => {
        closeResolvers.push(res);
        ws.close();
      });
    };

    ws.once('open', () =>
      resolve({ ws, receivedSeqs, receivedTimestamps, waitForTotal, closeAndWait })
    );
    ws.once('error', reject);
  });
}

describe('Phase 3 WebSocket Performance Verification (60 Concurrent Clients)', () => {
  const testRunSuffix = crypto.randomBytes(5).toString('hex');
  const matchId = `__test_perf_${testRunSuffix}`;

  let server: http.Server;
  let wss: WebSocketServer;
  let wsUrl = '';

  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    wss = attachWebSocketServer(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind perf server');
    }
    wsUrl = `ws://127.0.0.1:${addr.port}/ws?matchId=${matchId}&since=0`;

    await prisma.match.create({
      data: {
        id: matchId,
        title: 'Performance Benchmark Match',
        format: MatchFormat.T20,
        status: MatchStatus.LIVE,
        teamAName: 'Perf Alpha',
        teamAShort: 'PFA',
        teamBName: 'Perf Beta',
        teamBShort: 'PFB',
        scheduledAt: new Date(),
        maxOvers: 20,
        currentInnings: 1,
        battingTeam: 'PFA',
      },
    });
  });

  after(async () => {
    await flushPendingCommentaryTasks();
    await closeWebSocketServer(wss);
    await prisma.match.deleteMany({ where: { id: matchId } });
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await disconnectDatabase();
  });

  it('delivers 20 live balls across 60 concurrent clients under 1s with zero gaps or duplicates and full cleanup', async () => {
    const CLIENT_COUNT = 60;
    const BALL_COUNT = 20;

    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => createPerfClient(wsUrl))
    );
    assert.equal(clients.length, CLIENT_COUNT);
    assert.equal(matchEventBus.subscriberCount(matchId), CLIENT_COUNT);

    // Give replay tasks a brief moment to transition cleanly to live
    await new Promise((r) => setTimeout(r, 100));

    const commitTimes = new Map<number, number>();
    const unsubCommitTimer = matchEventBus.subscribeMatch(matchId, (event) => {
      commitTimes.set(event.seq, performance.now());
    });

    for (let i = 1; i <= BALL_COUNT; i++) {
      await recordBallTransaction(matchId, {
        batsmanName: `Perf Batter ${(i % 5) + 1}`,
        bowlerName: 'Perf Bowler',
        runsScored: i % 4,
        extras: 0,
        extraType: 'NONE',
        isWicket: false,
        wicketType: 'NONE',
      });
    }

    await Promise.all(clients.map((c) => c.waitForTotal(BALL_COUNT)));
    unsubCommitTimer();

    const expectedSeqs = Array.from({ length: BALL_COUNT }, (_, i) => i + 1);
    const latenciesMs: number[] = [];
    let missingCount = 0;
    let duplicateCount = 0;

    for (const client of clients) {
      const unique = new Set(client.receivedSeqs);
      duplicateCount += client.receivedSeqs.length - unique.size;
      for (const seq of expectedSeqs) {
        if (!unique.has(seq)) {
          missingCount += 1;
        }
      }
      assert.deepEqual(client.receivedSeqs, expectedSeqs);

      for (const seq of expectedSeqs) {
        const commitAt = commitTimes.get(seq)!;
        const deliveredAt = client.receivedTimestamps.get(seq)!;
        latenciesMs.push(Math.max(0, deliveredAt - commitAt));
      }
    }

    latenciesMs.sort((a, b) => a - b);
    const minLatency = latenciesMs[0] ?? 0;
    const p50Latency = latenciesMs[Math.floor(latenciesMs.length * 0.5)] ?? 0;
    const p95Latency = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;
    const maxLatency = latenciesMs[latenciesMs.length - 1] ?? 0;
    const memMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2));

    console.log(
      JSON.stringify({
        perfSummary: {
          concurrentClients: CLIENT_COUNT,
          ballsBroadcast: BALL_COUNT,
          totalDeliveries: latenciesMs.length,
          missingEvents: missingCount,
          duplicateEvents: duplicateCount,
          latencyMs: {
            min: Number(minLatency.toFixed(3)),
            p50: Number(p50Latency.toFixed(3)),
            p95: Number(p95Latency.toFixed(3)),
            max: Number(maxLatency.toFixed(3)),
          },
          processRssMb: memMb,
        },
      })
    );

    assert.equal(missingCount, 0);
    assert.equal(duplicateCount, 0);
    assert.ok(maxLatency < 1000, `Expected max delivery latency < 1000ms, got ${maxLatency}ms`);

    await Promise.all(clients.map((c) => c.closeAndWait()));
    // Allow close events to flush
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(matchEventBus.subscriberCount(matchId), 0);
    assert.equal(wss.clients.size, 0);
  });
});
