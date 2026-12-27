import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessageItem, SerializedBall, WsInboundEvent } from '../types/api';

export type WsConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

function resolveWsBaseUrl(): string {
  const explicitWs = (import.meta.env.VITE_WS_URL ?? '').trim();
  if (explicitWs) {
    const trimmed = explicitWs.replace(/\/+$/, '');
    return trimmed.endsWith('/ws') ? trimmed : `${trimmed}/ws`;
  }

  const configuredApi = (
    import.meta.env.VITE_API_URL ||
    import.meta.env.VITE_API_BASE_URL ||
    ''
  ).trim();
  if (/^https?:\/\//i.test(configuredApi)) {
    const parsedApi = new URL(configuredApi);
    const wsProto = parsedApi.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${parsedApi.host}/ws`;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (import.meta.env.PROD) {
    return `${protocol}//${window.location.host}/ws`;
  }
  return `${protocol}//localhost:4000/ws`;
}

const DEFAULT_WS_BASE_URL = resolveWsBaseUrl();

export interface UseMatchStreamOptions {
  matchId: string;
  initialBalls?: SerializedBall[];
  onBallReceived?: (ball: SerializedBall) => void;
  onChatReceived?: (message: ChatMessageItem) => void;
  enabled?: boolean;
}

export interface UseMatchStreamResult {
  balls: SerializedBall[];
  lastSeq: number;
  connectionStatus: WsConnectionStatus;
  reconnectAttempt: number;
  errorMessage: string | null;
  reconnectNow: () => void;
  seedInitialBalls: (initial: SerializedBall[]) => void;
}

function mergeOrderedBalls(
  existing: SerializedBall[],
  incoming: SerializedBall
): { next: SerializedBall[]; added: boolean } {
  const existingIdx = existing.findIndex((b) => b.seq === incoming.seq);
  if (existingIdx !== -1) {
    return { next: existing, added: false };
  }

  const next = [...existing, incoming];
  // Maintain strict ascending sequence order regardless of arrival timing
  if (next.length >= 2 && next[next.length - 2]!.seq > incoming.seq) {
    next.sort((a, b) => a.seq - b.seq);
  }
  return { next, added: true };
}

/**
 * Reliable WebSocket hook with:
 * - last received `seq` tracking (never advances past unprocessed deliveries)
 * - `since=<lastSeq>` replay on reconnect
 * - exponential backoff + jitter
 * - strict ascending sequence order & duplicate protection
 */
export function useMatchStream(options: UseMatchStreamOptions): UseMatchStreamResult {
  const { matchId, onBallReceived, onChatReceived, enabled = true } = options;

  const [balls, setBalls] = useState<SerializedBall[]>(() => options.initialBalls ?? []);
  const [lastSeq, setLastSeq] = useState<number>(() => {
    const init = options.initialBalls ?? [];
    return init[init.length - 1]?.seq ?? 0;
  });
  const [connectionStatus, setConnectionStatus] = useState<WsConnectionStatus>('connecting');
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(lastSeq);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);

  const onBallRef = useRef(onBallReceived);
  onBallRef.current = onBallReceived;
  const onChatRef = useRef(onChatReceived);
  onChatRef.current = onChatReceived;

  const clearReconnectTimer = () => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const seedInitialBalls = useCallback((initial: SerializedBall[]) => {
    const sorted = [...initial].sort((a, b) => a.seq - b.seq);
    const deduped: SerializedBall[] = [];
    let maxSeq = 0;
    for (const ball of sorted) {
      if (ball.seq > maxSeq) {
        deduped.push(ball);
        maxSeq = ball.seq;
      }
    }
    setBalls(deduped);
    lastSeqRef.current = maxSeq;
    setLastSeq(maxSeq);
  }, []);

  const connectRef = useRef<() => void>(() => {});

  const scheduleReconnect = useCallback(() => {
    if (unmountedRef.current || !enabled) {
      return;
    }
    clearReconnectTimer();

    const attempt = attemptRef.current;
    attemptRef.current = attempt + 1;
    setReconnectAttempt(attempt + 1);
    setConnectionStatus('reconnecting');

    // Exponential backoff capped at 15s + random jitter up to 600ms
    const baseDelay = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4));
    const jitter = Math.floor(Math.random() * 600);
    const delayMs = baseDelay + jitter;

    reconnectTimerRef.current = window.setTimeout(() => {
      connectRef.current();
    }, delayMs);
  }, [enabled]);

  const connect = useCallback(() => {
    if (unmountedRef.current || !enabled || !matchId) {
      return;
    }

    clearReconnectTimer();
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    setConnectionStatus(attemptRef.current > 0 ? 'reconnecting' : 'connecting');

    const url = new URL(DEFAULT_WS_BASE_URL, window.location.origin);
    url.searchParams.set('matchId', matchId);
    url.searchParams.set('since', String(lastSeqRef.current));

    const socket = new WebSocket(url.toString());
    wsRef.current = socket;

    socket.onopen = () => {
      if (unmountedRef.current) {
        socket.close();
        return;
      }
      attemptRef.current = 0;
      setReconnectAttempt(0);
      setConnectionStatus('connected');
      setErrorMessage(null);
    };

    socket.onmessage = (event) => {
      if (unmountedRef.current) return;

      let parsed: WsInboundEvent;
      try {
        parsed = JSON.parse(String(event.data)) as WsInboundEvent;
      } catch {
        return;
      }

      if (parsed.type === 'error') {
        setErrorMessage(parsed.message);
        return;
      }

      if (parsed.type === 'ball') {
        if (
          typeof parsed.seq !== 'number' ||
          !Number.isInteger(parsed.seq) ||
          parsed.seq <= lastSeqRef.current
        ) {
          return;
        }

        let processed = false;
        setBalls((prev) => {
          const { next, added } = mergeOrderedBalls(prev, parsed.ball);
          processed = added;
          return next;
        });

        // Advance lastSeq strictly after queueing valid ordered delivery
        lastSeqRef.current = Math.max(lastSeqRef.current, parsed.seq);
        setLastSeq(lastSeqRef.current);

        if (processed || parsed.seq > 0) {
          onBallRef.current?.(parsed.ball);
        }
        return;
      }

      if (parsed.type === 'commentary') {
        setBalls((prev) =>
          prev.map((ball) =>
            ball.id === parsed.ballId || ball.seq === parsed.seq
              ? {
                  ...ball,
                  commentary: parsed.commentary,
                  commentarySource: parsed.source,
                }
              : ball
          )
        );
        return;
      }

      if (parsed.type === 'chat') {
        onChatRef.current?.(parsed.message);
      }
    };

    socket.onerror = () => {
      if (unmountedRef.current) return;
      setErrorMessage('Live stream connection interrupted. Attempting to reconnect...');
    };

    socket.onclose = (closeEvent) => {
      if (unmountedRef.current) return;
      if (closeEvent.code === 4000 || closeEvent.code === 4004) {
        setConnectionStatus('disconnected');
        setErrorMessage(closeEvent.reason || 'Subscription rejected by server');
        return;
      }
      setErrorMessage((prev) => prev ?? 'Connection lost. Reconnecting from last sequence...');
      scheduleReconnect();
    };
  }, [enabled, matchId, scheduleReconnect]);

  connectRef.current = connect;

  useEffect(() => {
    unmountedRef.current = false;
    lastSeqRef.current = 0;
    setLastSeq(0);
    setBalls([]);
    attemptRef.current = 0;
    setReconnectAttempt(0);
    setErrorMessage(null);

    if (enabled && matchId) {
      connect();
    } else {
      setConnectionStatus('disconnected');
    }

    return () => {
      unmountedRef.current = true;
      clearReconnectTimer();
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.onmessage = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect, enabled, matchId]);

  const reconnectNow = useCallback(() => {
    attemptRef.current = 0;
    setReconnectAttempt(0);
    setErrorMessage(null);
    connect();
  }, [connect]);

  return {
    balls,
    lastSeq,
    connectionStatus,
    reconnectAttempt,
    errorMessage,
    reconnectNow,
    seedInitialBalls,
  };
}
