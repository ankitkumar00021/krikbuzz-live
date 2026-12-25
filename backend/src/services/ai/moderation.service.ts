import { z } from 'zod';
import { logger } from '../../utils/logger';
import { defaultAiClient, type AiClient } from './aiClient';

export interface ModerationDecision {
  allowed: boolean;
  reason: string;
  category: 'safe' | 'abuse' | 'harassment' | 'hate_or_threat';
  source: 'ai' | 'deterministic';
}

const aiModerationSchema = z.object({
  allowed: z.boolean(),
  category: z.enum(['safe', 'abuse', 'harassment', 'hate_or_threat']).default('safe'),
  reason: z.string().trim().min(1).max(200).optional(),
});

const THREAT_OR_HATE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(kill\s+your\s*self|kys|go\s+die|hope\s+you\s+die)\b/i,
  /\b(i\s+will\s+kill|going\s+to\s+kill|murder\s+you|shoot\s+you|bomb\s+the)\b/i,
  /\b(nigg(?:er|a)|fagg?ot|chink|spic|kike|wetback|paki|tranny)\b/i,
  /\b(rape\s+you|rapist)\b/i,
];

const SEVERE_ABUSE_OR_HARASSMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(fuck\s+you|fuck\s+off|mother\s*fucker|son\s+of\s+a\s+bitch)\b/i,
  /\b(asshole|bastard|bitch|cunt|whore|slut|retard(?:ed)?|dickhead|cocksucker)\b/i,
  /\b(you\s+are\s+(?:trash|garbage|pathetic|worthless|stupid\s+idiot))\b/i,
];

/**
 * Deterministic safety classifier allowing ordinary cricket banter while blocking abuse,
 * targeted harassment, hate speech, and violent threats.
 */
export function evaluateDeterministicModeration(text: string): ModerationDecision {
  const normalized = text.trim();

  for (const pattern of THREAT_OR_HATE_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        allowed: false,
        category: 'hate_or_threat',
        reason: 'Message blocked due to hateful or threatening content.',
        source: 'deterministic',
      };
    }
  }

  for (const pattern of SEVERE_ABUSE_OR_HARASSMENT_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        allowed: false,
        category: 'abuse',
        reason: 'Message blocked due to abusive language or targeted harassment.',
        source: 'deterministic',
      };
    }
  }

  return {
    allowed: true,
    category: 'safe',
    reason: 'Message passed safety checks.',
    source: 'deterministic',
  };
}

/**
 * Moderate fan chat text using deterministic safety checks plus AI contextual moderation
 * when configured, falling back safely to deterministic moderation if AI is unavailable.
 */
export async function moderateChatMessage(
  text: string,
  aiClient: AiClient = defaultAiClient
): Promise<ModerationDecision> {
  const deterministic = evaluateDeterministicModeration(text);
  if (!deterministic.allowed) {
    return deterministic;
  }

  if (!aiClient.isConfigured()) {
    return deterministic;
  }

  try {
    const aiResult = await aiClient.complete({
      systemPrompt:
        'You moderate live cricket fan chat. Respond ONLY with JSON {"allowed": boolean, "category": "safe"|"abuse"|"harassment"|"hate_or_threat", "reason": string}. Block abusive language, targeted harassment, hate speech, or violent threats. ALLOW ordinary cricket banter and competitive sports opinions (e.g. "terrible shot", "what a six", "bowled him", "umpire missed that").',
      userPrompt: `Chat message: ${JSON.stringify(text)}`,
      temperature: 0,
      maxTokens: 100,
      responseFormat: 'json',
    });

    const parsedJson = JSON.parse(aiResult.text) as unknown;
    const validated = aiModerationSchema.safeParse(parsedJson);
    if (!validated.success) {
      logger.warn('AI moderation returned invalid schema; falling back to deterministic check');
      return deterministic;
    }

    return {
      allowed: validated.data.allowed,
      category: validated.data.category,
      reason:
        validated.data.reason ??
        (validated.data.allowed
          ? 'Message approved.'
          : 'Message rejected by content moderation.'),
      source: 'ai',
    };
  } catch (error) {
    logger.warn('AI moderation failed; using deterministic safety fallback', {
      error: error instanceof Error ? error.message : String(error),
    });
    return deterministic;
  }
}
