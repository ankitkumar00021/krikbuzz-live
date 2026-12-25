import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { MatchFormat, MatchStatus } from '@prisma/client';
import { WebSocket, type WebSocketServer } from 'ws';
import { createApp } from '../src/app';
import { disconnectDatabase, prisma } from '../src/config/prisma';
import { createUserRateLimiter } from '../src/middleware/rateLimit';
import {
  HttpAiClient,
  type AiClient,
  type AiCompletionRequest,
  type AiCompletionResult,
} from '../src/services/ai/aiClient';
import {
  answerMatchQuestion,
  validateGroundedAnswer,
} from '../src/services/ai/askMatch.service';
import {
  buildDeterministicCommentary,
  flushPendingCommentaryTasks,
  generateAndBroadcastCommentary,
  generateBallCommentaryText,
} from '../src/services/ai/commentary.service';
import {
  evaluateDeterministicModeration,
  moderateChatMessage,
} from '../src/services/ai/moderation.service';
import { recordBallTransaction } from '../src/services/match.service';
import { attachWebSocketServer, closeWebSocketServer } from '../src/ws';

async function requestJson<T = any>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; body: T; headers: Headers }> {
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
  const body = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, body, headers: res.headers };
}

describe('Phase 5 Fan Chat & AI Engine', () => {
  const testRunSuffix = crypto.randomBytes(5).toString('hex');
  const createdMatchIds: string[] = [];
  const createdUserIds: string[] = [];

  let server: http.Server;
  let wss: WebSocketServer;
  let baseUrl = '';
  let wsBaseUrl = '';

  let fanOneToken = '';
  let fanOneUsername = '';
  let fanTwoToken = '';

  async function createTestMatch(suffix: string, maxOvers = 5): Promise<string> {
    const id = `__test_p5_${suffix}_${testRunSuffix}`;
    await prisma.match.create({
      data: {
        id,
        title: `Phase 5 Match ${suffix}`,
        format: MatchFormat.T20,
        status: MatchStatus.LIVE,
        teamAName: 'AI Strikers',
        teamAShort: 'AIS',
        teamBName: 'Data Challengers',
        teamBShort: 'DCH',
        scheduledAt: new Date(),
        maxOvers,
        currentInnings: 1,
        battingTeam: 'AIS',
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
      throw new Error('Failed to bind Phase 5 test server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;

    const fan1 = await requestJson<{
      token: string;
      user: { id: string; username: string };
    }>(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: `__test_p5_fan1_${testRunSuffix}@krikbuzz.local`,
        password: 'FanPassword123!',
        username: `p5_fan1_${testRunSuffix}`,
        displayName: 'Kiran Fan',
      },
    });
    assert.equal(fan1.status, 201);
    createdUserIds.push(fan1.body.user.id);
    fanOneToken = fan1.body.token;
    fanOneUsername = fan1.body.user.username;

    const fan2 = await requestJson<{
      token: string;
      user: { id: string };
    }>(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: `__test_p5_fan2_${testRunSuffix}@krikbuzz.local`,
        password: 'FanPassword123!',
        username: `p5_fan2_${testRunSuffix}`,
        displayName: 'Riya Fan',
      },
    });
    assert.equal(fan2.status, 201);
    createdUserIds.push(fan2.body.user.id);
    fanTwoToken = fan2.body.token;
  });

  after(async () => {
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

  it('supports Groq and Gemini HTTP adapters, enforces timeouts, retries transient errors, and falls back safely', async () => {
    // 1. Groq request formatting & response parsing
    let capturedUrl = '';
    let capturedAuth = '';
    const groqClient = new HttpAiClient({
      provider: 'groq',
      apiKey: 'test-key-never-logged',
      model: 'llama-3.1-8b-instant',
      timeoutMs: 1000,
      maxRetries: 0,
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Cracking boundary through cover!' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    const groqRes = await groqClient.complete({
      systemPrompt: 'sys',
      userPrompt: 'usr',
    });
    assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(capturedAuth, 'Bearer test-key-never-logged');
    assert.equal(groqRes.text, 'Cracking boundary through cover!');

    // 2. Gemini retry on transient 503 then success
    let geminiCalls = 0;
    const geminiClient = new HttpAiClient({
      provider: 'gemini',
      apiKey: 'test-gemini-key',
      model: 'gemini-2.0-flash',
      timeoutMs: 1000,
      maxRetries: 1,
      fetchFn: async (input) => {
        geminiCalls += 1;
        assert.ok(String(input).includes('gemini-2.0-flash:generateContent'));
        if (geminiCalls === 1) {
          return new Response('temporary overload', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Clean strike over mid-wicket!' }] } }],
          }),
          { status: 200 }
        );
      },
    });
    const geminiRes = await geminiClient.complete({ systemPrompt: 's', userPrompt: 'u' });
    assert.equal(geminiCalls, 2);
    assert.equal(geminiRes.text, 'Clean strike over mid-wicket!');

    // 3. Timeout triggers deterministic commentary fallback
    const slowClient = new HttpAiClient({
      provider: 'groq',
      apiKey: 'test-key',
      model: 'llama-3.1-8b-instant',
      timeoutMs: 40,
      maxRetries: 0,
      fetchFn: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    });

    const sampleBall = {
      id: 'b_timeout',
      matchId: 'm_timeout',
      seq: 1,
      sequence: 1,
      cycle: 1,
      innings: 1,
      overNumber: 0,
      ballNumber: 1,
      overLabel: '0.1',
      batsmanName: 'S. Gill',
      nonStrikerName: 'R. Sharma',
      bowlerName: 'M. Starc',
      runsScored: 6,
      extras: 0,
      totalRunsOnBall: 6,
      extraType: 'NONE' as const,
      isLegalDelivery: true,
      isBoundary: true,
      isSix: true,
      isWicket: false,
      wicketType: 'NONE' as const,
      dismissedPlayer: null,
      commentary: null,
      totalRuns: 6,
      totalWickets: 0,
      createdAt: new Date(),
    };

    const fallbackResult = await generateBallCommentaryText(sampleBall, slowClient);
    assert.equal(fallbackResult.source, 'fallback');
    assert.equal(fallbackResult.commentary, buildDeterministicCommentary(sampleBall));
    assert.ok(fallbackResult.commentary.includes('SIX!'));
  });

  it('generates async ball commentary, persists it, and broadcasts commentary update without blocking ball delivery', async () => {
    const matchId = await createTestMatch('commentary_ws');

    const receivedEvents: Array<{ type: string; seq?: number; commentary?: string; source?: string }> =
      [];
    const ws = new WebSocket(`${wsBaseUrl}?matchId=${matchId}&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    ws.on('message', (data) => {
      receivedEvents.push(JSON.parse(data.toString()));
    });

    // Record a SIX -> ball event arrives immediately, followed asynchronously by commentary update
    const recorded = await recordBallTransaction(matchId, {
      batsmanName: 'V. Kohli',
      nonStrikerName: 'R. Sharma',
      bowlerName: 'P. Cummins',
      runsScored: 6,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });

    await flushPendingCommentaryTasks();
    await new Promise((r) => setTimeout(r, 50));

    const ballEventIndex = receivedEvents.findIndex((e) => e.type === 'ball' && e.seq === 1);
    const commEventIndex = receivedEvents.findIndex(
      (e) => e.type === 'commentary' && e.seq === 1
    );
    assert.ok(ballEventIndex !== -1, 'Expected ball event on WebSocket');
    assert.ok(commEventIndex !== -1, 'Expected commentary update event on WebSocket');
    assert.ok(ballEventIndex < commEventIndex, 'Ball must broadcast before commentary update');

    const updatedDbBall = await prisma.ball.findUniqueOrThrow({ where: { id: recorded.ball.id } });
    assert.ok(updatedDbBall.commentary && updatedDbBall.commentary.includes('SIX!'));

    // Also test AI-generated commentary path directly with a mock AiClient
    const mockAiClient: AiClient = {
      provider: 'groq',
      model: 'mock-model',
      isConfigured: () => true,
      complete: async (_req: AiCompletionRequest): Promise<AiCompletionResult> => ({
        text: '0.1 — Towering six by V. Kohli off P. Cummins!',
        provider: 'groq',
        model: 'mock-model',
      }),
    };
    const aiComm = await generateAndBroadcastCommentary(recorded.ball, { aiClient: mockAiClient });
    assert.equal(aiComm?.source, 'ai');
    assert.equal(aiComm?.commentary, '0.1 — Towering six by V. Kohli off P. Cummins!');

    ws.close();
    await new Promise<void>((resolve) => ws.once('close', () => resolve()));
  });

  it('answers grounded match questions accurately, refuses unavailable info, and rejects hallucinated LLM numbers', async () => {
    const matchId = await createTestMatch('ask_qa', 1);

    // Before any balls are bowled, top scorer is unavailable
    const noBallsAsk = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      {
        method: 'POST',
        body: { question: 'Who is the top scorer?' },
      }
    );
    assert.equal(noBallsAsk.status, 200);
    assert.match(noBallsAsk.body.answer, /not available|no deliveries/i);

    // Bowl 6 legal balls + 1 wide in Innings 1:
    // Kohli: 4 + 6 + 1 = 11 runs (3 balls), Sharma: 0 + 2 + 0 = 2 runs (3 balls), plus 1 wide -> 14/1 (1.0 ov)
    await recordBallTransaction(matchId, {
      batsmanName: 'V. Kohli',
      nonStrikerName: 'R. Sharma',
      bowlerName: 'M. Starc',
      runsScored: 4,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });
    await recordBallTransaction(matchId, {
      batsmanName: 'V. Kohli',
      nonStrikerName: 'R. Sharma',
      bowlerName: 'M. Starc',
      runsScored: 0,
      extras: 1,
      extraType: 'WIDE',
      isWicket: false,
      wicketType: 'NONE',
    });
    await recordBallTransaction(matchId, {
      batsmanName: 'V. Kohli',
      nonStrikerName: 'R. Sharma',
      bowlerName: 'M. Starc',
      runsScored: 6,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });
    await recordBallTransaction(matchId, {
      batsmanName: 'V. Kohli',
      nonStrikerName: 'R. Sharma',
      bowlerName: 'M. Starc',
      runsScored: 1,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });
    await recordBallTransaction(matchId, {
      batsmanName: 'R. Sharma',
      nonStrikerName: 'V. Kohli',
      bowlerName: 'M. Starc',
      runsScored: 0,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });
    await recordBallTransaction(matchId, {
      batsmanName: 'R. Sharma',
      nonStrikerName: 'V. Kohli',
      bowlerName: 'M. Starc',
      runsScored: 2,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });

    // Check runs required during Innings 1 -> unavailable
    const runsReqInn1 = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      {
        method: 'POST',
        body: { question: 'How many runs are required to win?' },
      }
    );
    assert.equal(runsReqInn1.status, 200);
    assert.match(runsReqInn1.body.answer, /not available/i);

    // Finish Innings 1 (6th legal ball) -> Innings 2 target = 15; bowl 1 ball in Innings 2 (4 runs) -> 11 required from 5 balls
    await recordBallTransaction(matchId, {
      batsmanName: 'R. Sharma',
      nonStrikerName: 'V. Kohli',
      bowlerName: 'M. Starc',
      runsScored: 0,
      extras: 0,
      extraType: 'NONE',
      isWicket: true,
      wicketType: 'BOWLED',
    });
    await recordBallTransaction(matchId, {
      batsmanName: 'D. Warner',
      nonStrikerName: 'T. Head',
      bowlerName: 'J. Bumrah',
      runsScored: 4,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
      wicketType: 'NONE',
    });

    // Grounded Q&A checks
    const topScorerRes = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      { method: 'POST', body: { question: 'Who is the top scorer?' } }
    );
    assert.equal(topScorerRes.status, 200);
    assert.match(topScorerRes.body.answer, /V\. Kohli/);
    assert.match(topScorerRes.body.answer, /\b11\b/);

    const runsReqRes = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      { method: 'POST', body: { question: 'Runs required to win?' } }
    );
    assert.equal(runsReqRes.status, 200);
    assert.match(runsReqRes.body.answer, /\b11\b/);
    assert.match(runsReqRes.body.answer, /\b15\b/);

    const batsmenRes = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      { method: 'POST', body: { question: 'Who are the current batsmen?' } }
    );
    assert.match(batsmenRes.body.answer, /D\. Warner/);
    assert.match(batsmenRes.body.answer, /T\. Head/);

    const bowlerRes = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      { method: 'POST', body: { question: 'Who is the current bowler?' } }
    );
    assert.match(bowlerRes.body.answer, /J\. Bumrah/);

    const overRes = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      { method: 'POST', body: { question: 'Give me the recent over summary' } }
    );
    assert.match(overRes.body.answer, /\b4\b/);

    const outOfScopeRes = await requestJson<{ answer: string }>(
      baseUrl,
      `/api/matches/${matchId}/ask`,
      { method: 'POST', body: { question: 'What is the weather forecast at the stadium?' } }
    );
    assert.equal(outOfScopeRes.status, 200);
    assert.match(outOfScopeRes.body.answer, /not available/i);

    // Incorrect statistical claim from LLM MUST be rejected in favor of deterministic ground truth
    assert.equal(
      validateGroundedAnswer('V. Kohli has scored 99 runs off 3 balls.', {
        topScorer: { name: 'V. Kohli', runs: 11, ballsFaced: 3 },
      }),
      false
    );

    const hallucinatingAiClient: AiClient = {
      provider: 'groq',
      model: 'mock-hallucinator',
      isConfigured: () => true,
      complete: async () => ({
        text: 'V. Kohli leads with 88 runs from 14 balls.',
        provider: 'groq',
        model: 'mock-hallucinator',
      }),
    };
    const groundedFallback = await answerMatchQuestion(
      matchId,
      'Who is the top scorer?',
      hallucinatingAiClient
    );
    assert.match(groundedFallback.answer, /\b11\b/);
    assert.doesNotMatch(groundedFallback.answer, /\b88\b/);
  });

  it('persists and broadcasts moderated fan chat, rejects abusive messages with 422, and enforces 5-per-10s rate limit with 429', async () => {
    const matchId = await createTestMatch('fan_chat');

    // Unauthenticated chat rejected
    const unauth = await requestJson(baseUrl, `/api/matches/${matchId}/chat`, {
      method: 'POST',
      body: { text: 'Hello!' },
    });
    assert.equal(unauth.status, 401);

    // Connect WebSocket client to verify live chat broadcast
    const chatEvents: Array<{ type: string; message?: { text: string; username: string } }> = [];
    const ws = new WebSocket(`${wsBaseUrl}?matchId=${matchId}&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString());
      if (parsed.type === 'chat') {
        chatEvents.push(parsed);
      }
    });

    // Moderation blocks abusive / hateful / threatening messages with HTTP 422 and never persists or broadcasts
    // (Use fanTwo here so fanOne starts with a fresh 5-message rate-limit window below)
    for (const badText of [
      'You are a worthless idiot, fuck off!',
      'I will kill you after this match',
    ]) {
      const modRes = await requestJson<{ error: { code: string } }>(
        baseUrl,
        `/api/matches/${matchId}/chat`,
        {
          method: 'POST',
          token: fanTwoToken,
          body: { text: badText },
        }
      );
      assert.equal(modRes.status, 422);
      assert.equal(modRes.body.error.code, 'MODERATION_REJECTED');
    }

    // Also test AI moderation fallback when AI fails -> allows harmless cricket banter
    const brokenAiClient: AiClient = {
      provider: 'gemini',
      model: 'mock-down',
      isConfigured: () => true,
      complete: async () => {
        throw new Error('Upstream unavailable');
      },
    };
    const banterDecision = await moderateChatMessage(
      'What a terrible shot! Bowlers are crushing them!',
      brokenAiClient
    );
    assert.equal(banterDecision.allowed, true);
    assert.equal(banterDecision.source, 'deterministic');

    assert.equal(evaluateDeterministicModeration('What a fantastic six!').allowed, true);

    // Check 5-message rate limit boundary for fanOne (messages 1..5 succeed, 6th returns 429)
    const banterMessages = [
      'What a fantastic six!',
      'Great bowling change here!',
      'Come on AIS, defend this total!',
      'That yorker was unplayable!',
      'What a thriller of a match!',
    ];

    for (const msgText of banterMessages) {
      const postRes = await requestJson<{
        message: { id: string; username: string; text: string; createdAt: string };
      }>(baseUrl, `/api/matches/${matchId}/chat`, {
        method: 'POST',
        token: fanOneToken,
        body: { text: msgText },
      });
      assert.equal(postRes.status, 201);
      assert.equal(postRes.body.message.username, fanOneUsername);
      assert.equal(postRes.body.message.text, msgText);
      assert.ok(postRes.body.message.createdAt);
    }

    // 6th message within 10s MUST return 429
    const rateLimited = await requestJson<{ error: { code: string } }>(
      baseUrl,
      `/api/matches/${matchId}/chat`,
      {
        method: 'POST',
        token: fanOneToken,
        body: { text: 'Sixth message should be rate limited!' },
      }
    );
    assert.equal(rateLimited.status, 429);
    assert.equal(rateLimited.body.error.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(rateLimited.headers.get('retry-after'));

    // Second user has an independent rate-limit bucket and succeeds
    const fanTwoRes = await requestJson<{ message: { text: string } }>(
      baseUrl,
      `/api/matches/${matchId}/chat`,
      {
        method: 'POST',
        token: fanTwoToken,
        body: { text: 'Riya cheering for DCH!' },
      }
    );
    assert.equal(fanTwoRes.status, 201);

    await new Promise((r) => setTimeout(r, 80));

    // Only the 6 approved messages were persisted and broadcast (never the 2 rejected or 1 rate-limited)
    const historyRes = await requestJson<{ messages: Array<{ text: string }> }>(
      baseUrl,
      `/api/matches/${matchId}/chat`
    );
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.body.messages.length, 6);
    assert.equal(chatEvents.length, 6);
    assert.equal(chatEvents[0]?.message?.username, fanOneUsername);

    // Verify sliding-window rate limiter resets cleanly after 10s window elapses
    let fakeNow = 100_000;
    const limiter = createUserRateLimiter({
      maxRequests: 5,
      windowMs: 10_000,
      nowFn: () => fakeNow,
    });
    const fakeReq = { user: { id: 'u1' } } as any;
    const fakeRes = { setHeader: () => {} } as any;
    const runLimiter = () =>
      new Promise<unknown>((resolve) => {
        limiter(fakeReq, fakeRes, (err?: unknown) => resolve(err ?? null));
      });

    for (let i = 0; i < 5; i++) {
      assert.equal(await runLimiter(), null);
    }
    const err6 = (await runLimiter()) as { statusCode?: number } | null;
    assert.equal(err6?.statusCode, 429);

    fakeNow += 10_001;
    assert.equal(await runLimiter(), null);

    ws.close();
    await new Promise<void>((resolve) => ws.once('close', () => resolve()));
  });
});
