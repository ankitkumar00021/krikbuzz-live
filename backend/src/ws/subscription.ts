import { matchParamsSchema, sinceQueryValueSchema } from '../validators/match.validator';

export interface ParsedWsSubscription {
  matchId: string;
  since: number;
}

export type WsSubscriptionParseResult =
  | { ok: true; value: ParsedWsSubscription }
  | { ok: false; code: 'INVALID_SUBSCRIPTION'; message: string };

/**
 * Parse and validate WebSocket subscription query parameters (`matchId` and optional `since`).
 */
export function parseWsSubscriptionUrl(rawUrl: string | undefined): WsSubscriptionParseResult {
  let url: URL;
  try {
    url = new URL(rawUrl ?? '', 'http://localhost');
  } catch {
    return {
      ok: false,
      code: 'INVALID_SUBSCRIPTION',
      message: 'Malformed WebSocket request URL',
    };
  }

  const rawMatchId = url.searchParams.get('matchId');
  const matchIdParsed = matchParamsSchema.safeParse({ id: rawMatchId ?? '' });
  if (!matchIdParsed.success) {
    return {
      ok: false,
      code: 'INVALID_SUBSCRIPTION',
      message: matchIdParsed.error.issues[0]?.message ?? 'Invalid matchId parameter',
    };
  }

  const rawSince = url.searchParams.get('since');
  let since = 0;

  if (rawSince !== null) {
    const sinceParsed = sinceQueryValueSchema.safeParse(rawSince);
    if (!sinceParsed.success) {
      return {
        ok: false,
        code: 'INVALID_SUBSCRIPTION',
        message: sinceParsed.error.issues[0]?.message ?? 'Invalid since parameter',
      };
    }
    since = sinceParsed.data;
  }

  return {
    ok: true,
    value: {
      matchId: matchIdParsed.data.id,
      since,
    },
  };
}
