import { ExtraType, WicketType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { matchEventBus, type MatchEventBus } from '../../events/matchEventBus';
import { logger } from '../../utils/logger';
import type { SerializedBall } from '../match.service';
import { defaultAiClient, type AiClient } from './aiClient';

export interface CommentaryGenerationResult {
  commentary: string;
  source: 'ai' | 'fallback';
}

const pendingTasks = new Set<Promise<void>>();

/**
 * Generate deterministic, accurate cricket commentary from persisted ball fields.
 */
export function buildDeterministicCommentary(ball: SerializedBall): string {
  const scoreSummary = `(${ball.totalRuns}/${ball.totalWickets})`;

  if (ball.isWicket && ball.wicketType !== WicketType.NONE) {
    const dismissed = ball.dismissedPlayer ?? ball.batsmanName;
    const wicketLabel = ball.wicketType.toLowerCase().replace(/_/g, ' ');
    return `${ball.overLabel} — OUT! ${dismissed} dismissed (${wicketLabel}) by ${ball.bowlerName}. ${scoreSummary}`;
  }

  if (ball.extraType === ExtraType.WIDE) {
    return `${ball.overLabel} — Wide from ${ball.bowlerName}; ${ball.extras} extra${ball.extras === 1 ? '' : 's'} added. ${scoreSummary}`;
  }

  if (ball.extraType === ExtraType.NO_BALL) {
    const batNote =
      ball.runsScored > 0 ? ` and ${ball.batsmanName} scores ${ball.runsScored} off the bat` : '';
    return `${ball.overLabel} — No-ball from ${ball.bowlerName}${batNote}. ${scoreSummary}`;
  }

  if (ball.extraType === ExtraType.BYE || ball.extraType === ExtraType.LEG_BYE) {
    const label = ball.extraType === ExtraType.BYE ? 'bye' : 'leg-bye';
    return `${ball.overLabel} — ${ball.extras} ${label}${ball.extras === 1 ? '' : 's'} off ${ball.bowlerName}. ${scoreSummary}`;
  }

  if (ball.isSix || ball.runsScored === 6) {
    return `${ball.overLabel} — SIX! ${ball.batsmanName} launches ${ball.bowlerName} over the boundary! ${scoreSummary}`;
  }

  if (ball.isBoundary || ball.runsScored === 4) {
    return `${ball.overLabel} — FOUR! ${ball.batsmanName} drives ${ball.bowlerName} to the fence. ${scoreSummary}`;
  }

  if (ball.runsScored === 0) {
    return `${ball.overLabel} — Dot ball; ${ball.bowlerName} keeps ${ball.batsmanName} quiet. ${scoreSummary}`;
  }

  return `${ball.overLabel} — ${ball.runsScored} run${ball.runsScored === 1 ? '' : 's'} for ${ball.batsmanName} off ${ball.bowlerName}. ${scoreSummary}`;
}

function sanitizeCommentaryLine(raw: string): string | null {
  const singleLine = raw.replace(/\s+/g, ' ').trim();
  if (singleLine.length < 6 || singleLine.length > 240) {
    return null;
  }
  return singleLine;
}

/**
 * Generate one concise cricket commentary line via the configured AI provider,
 * falling back deterministically if AI is unconfigured, times out, or fails.
 */
export async function generateBallCommentaryText(
  ball: SerializedBall,
  aiClient: AiClient = defaultAiClient
): Promise<CommentaryGenerationResult> {
  if (!aiClient.isConfigured()) {
    return {
      commentary: buildDeterministicCommentary(ball),
      source: 'fallback',
    };
  }

  const ballPayload = {
    innings: ball.innings,
    overLabel: ball.overLabel,
    batsmanName: ball.batsmanName,
    nonStrikerName: ball.nonStrikerName,
    bowlerName: ball.bowlerName,
    runsScored: ball.runsScored,
    extras: ball.extras,
    extraType: ball.extraType,
    isBoundary: ball.isBoundary,
    isSix: ball.isSix,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    totalRuns: ball.totalRuns,
    totalWickets: ball.totalWickets,
  };

  try {
    const result = await aiClient.complete({
      systemPrompt:
        'You are a live cricket commentator. Write exactly ONE concise, natural commentary line (under 180 characters) using ONLY the provided delivery JSON. Never invent players, venues, or unprovided numbers.',
      userPrompt: `Delivery data: ${JSON.stringify(ballPayload)}`,
      temperature: 0.4,
      maxTokens: 90,
      responseFormat: 'text',
    });

    const sanitized = sanitizeCommentaryLine(result.text);
    if (!sanitized) {
      return {
        commentary: buildDeterministicCommentary(ball),
        source: 'fallback',
      };
    }

    return {
      commentary: sanitized,
      source: 'ai',
    };
  } catch (error) {
    logger.warn('AI ball commentary failed; using deterministic fallback', {
      matchId: ball.matchId,
      seq: ball.seq,
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      commentary: buildDeterministicCommentary(ball),
      source: 'fallback',
    };
  }
}

/**
 * Generate, persist, and broadcast a commentary update for an already-committed ball.
 */
export async function generateAndBroadcastCommentary(
  ball: SerializedBall,
  options: { aiClient?: AiClient; eventBus?: MatchEventBus } = {}
): Promise<CommentaryGenerationResult | null> {
  const aiClient = options.aiClient ?? defaultAiClient;
  const eventBus = options.eventBus ?? matchEventBus;

  const generated = await generateBallCommentaryText(ball, aiClient);

  try {
    const updated = await prisma.ball.updateMany({
      where: { id: ball.id },
      data: { commentary: generated.commentary },
    });

    if (updated.count === 0) {
      // Ball may have been cleaned up in isolated test teardown.
      return null;
    }

    eventBus.publishCommentary({
      type: 'commentary',
      matchId: ball.matchId,
      ballId: ball.id,
      seq: ball.seq,
      commentary: generated.commentary,
      source: generated.source,
    });

    return generated;
  } catch (error) {
    logger.warn('Failed to persist generated ball commentary', {
      matchId: ball.matchId,
      ballId: ball.id,
      seq: ball.seq,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Trigger asynchronous commentary generation without blocking ball persistence or broadcast.
 */
export function enqueueBallCommentary(ball: SerializedBall): void {
  const task = new Promise<void>((resolve) => {
    setImmediate(() => {
      void generateAndBroadcastCommentary(ball)
        .catch((error) => {
          logger.warn('Unexpected error in async commentary task', {
            matchId: ball.matchId,
            seq: ball.seq,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(resolve);
    });
  });

  pendingTasks.add(task);
  void task.finally(() => {
    pendingTasks.delete(task);
  });
}

/**
 * Wait for any in-flight background commentary tasks to finish (used in shutdown and test teardown).
 */
export async function flushPendingCommentaryTasks(): Promise<void> {
  while (pendingTasks.size > 0) {
    await Promise.allSettled([...pendingTasks]);
  }
}
