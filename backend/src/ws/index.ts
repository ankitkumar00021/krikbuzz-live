import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { env } from '../config/env';
import {
  matchEventBus,
  type BallBroadcastEvent,
  type MatchEventBus,
  type MatchStreamEvent,
} from '../events/matchEventBus';
import {
  ensureMatchExists,
  getMatchBallsSince,
  type SerializedBall,
} from '../services/match.service';
import { AppError } from '../utils/AppError';
import { logger } from '../utils/logger';
import { parseWsSubscriptionUrl } from './subscription';

const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_MAX_CONNECTIONS = 1000;
const DEFAULT_MAX_CONNECTIONS_PER_IP = 200;
const DEFAULT_MAX_PAYLOAD_BYTES = 16 * 1024;
const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024;

export interface WebSocketServerOptions {
  heartbeatIntervalMs?: number;
  maxConnections?: number;
  maxConnectionsPerIp?: number;
  maxPayloadBytes?: number;
  maxBufferedBytes?: number;
  allowedOrigins?: readonly string[];
  eventBus?: MatchEventBus;
}

interface ClientSession {
  socket: WebSocket;
  isAlive: boolean;
  cleanup: () => void;
}

const serializedEventCache = new WeakMap<MatchStreamEvent, string>();

function serializeStreamEvent(event: MatchStreamEvent): string {
  let payload = serializedEventCache.get(event);
  if (!payload) {
    payload = JSON.stringify(event);
    serializedEventCache.set(event, payload);
  }
  return payload;
}

function toBallEventPayload(ball: SerializedBall): string {
  const event: BallBroadcastEvent = {
    type: 'ball',
    matchId: ball.matchId,
    seq: ball.seq,
    ball,
  };
  return JSON.stringify(event);
}

function sendErrorAndClose(
  socket: WebSocket,
  closeCode: number,
  errorCode: string,
  message: string
): void {
  if (socket.readyState === WebSocket.OPEN) {
    try {
      socket.send(
        JSON.stringify({
          type: 'error',
          code: errorCode,
          message,
        })
      );
    } catch {
      // Ignore send failure during error close
    }
  }

  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
    socket.close(closeCode, message.slice(0, 120));
  }
}

/**
 * Attach the gapless replay-to-live WebSocket server on `/ws`.
 */
export function attachWebSocketServer(
  httpServer: HttpServer,
  options: WebSocketServerOptions = {}
): WebSocketServer {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  const maxConnectionsPerIp = options.maxConnectionsPerIp ?? DEFAULT_MAX_CONNECTIONS_PER_IP;
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  const maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  const allowedOrigins = options.allowedOrigins ?? env.corsOrigins;
  const eventBus = options.eventBus ?? matchEventBus;

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: maxPayloadBytes,
  });

  const sessions = new Set<ClientSession>();
  const connectionsByIp = new Map<string, number>();

  const resolveClientIp = (request: { headers: Record<string, string | string[] | undefined>; socket: { remoteAddress?: string } }): string => {
    if (env.trustProxy) {
      const forwarded = request.headers['x-forwarded-for'];
      const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
      if (firstForwarded && firstForwarded.trim()) {
        return firstForwarded.trim();
      }
    }
    return request.socket.remoteAddress ?? 'unknown';
  };

  const heartbeatTimer = setInterval(() => {
    for (const session of [...sessions]) {
      if (!session.isAlive) {
        logger.warn('Terminating stale WebSocket connection (missed pong)');
        session.cleanup();
        session.socket.terminate();
        continue;
      }

      session.isAlive = false;
      if (session.socket.readyState === WebSocket.OPEN) {
        try {
          session.socket.ping();
        } catch {
          session.cleanup();
          session.socket.terminate();
        }
      }
    }
  }, heartbeatIntervalMs);

  heartbeatTimer.unref?.();

  wss.on('connection', (socket, request) => {
    const requestOrigin = request.headers.origin;
    if (requestOrigin && !allowedOrigins.includes(requestOrigin)) {
      logger.warn('Rejected WebSocket connection from disallowed Origin', { origin: requestOrigin });
      sendErrorAndClose(socket, 4003, 'CORS_ORIGIN_DENIED', 'Origin is not allowed');
      return;
    }

    if (sessions.size >= maxConnections) {
      logger.warn('WebSocket connection limit reached', { maxConnections });
      sendErrorAndClose(socket, 4008, 'CONNECTION_LIMIT_REACHED', 'Server connection limit reached');
      return;
    }

    const clientIp = resolveClientIp(request);
    const activeForIp = connectionsByIp.get(clientIp) ?? 0;
    if (activeForIp >= maxConnectionsPerIp) {
      logger.warn('WebSocket per-IP connection limit reached', {
        clientIp,
        maxConnectionsPerIp,
      });
      sendErrorAndClose(
        socket,
        4008,
        'IP_CONNECTION_LIMIT_REACHED',
        'Too many concurrent WebSocket connections from this IP'
      );
      return;
    }

    const parsed = parseWsSubscriptionUrl(request.url);
    if (!parsed.ok) {
      sendErrorAndClose(socket, 4000, parsed.code, parsed.message);
      return;
    }

    const { matchId, since } = parsed.value;
    connectionsByIp.set(clientIp, activeForIp + 1);

    let phase: 'replaying' | 'live' | 'closed' = 'replaying';
    const isClosed = (): boolean => phase === 'closed';
    let lastDeliveredSeq = since;
    let bufferedEvents: BallBroadcastEvent[] = [];
    let pendingAuxEvents: MatchStreamEvent[] = [];
    let reconciling = false;
    let unsubscribe: (() => void) | null = null;

    const session: ClientSession = {
      socket,
      isAlive: true,
      cleanup: () => {
        if (phase === 'closed') {
          return;
        }
        phase = 'closed';
        bufferedEvents = [];
        pendingAuxEvents = [];
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        sessions.delete(session);
        const remaining = (connectionsByIp.get(clientIp) ?? 1) - 1;
        if (remaining <= 0) {
          connectionsByIp.delete(clientIp);
        } else {
          connectionsByIp.set(clientIp, remaining);
        }
      },
    };

    sessions.add(session);

    const safeSendRaw = (payload: string, onSuccess?: () => void): boolean => {
      if (isClosed() || socket.readyState !== WebSocket.OPEN) {
        return false;
      }

      if (socket.bufferedAmount > maxBufferedBytes) {
        logger.warn('Terminating slow WebSocket client due to backpressure', {
          matchId,
          bufferedAmount: socket.bufferedAmount,
          maxBufferedBytes,
        });
        session.cleanup();
        socket.terminate();
        return false;
      }

      try {
        socket.send(payload, (err) => {
          if (err && !isClosed()) {
            logger.warn('WebSocket send failed; cleaning up client', {
              matchId,
              error: err.message,
            });
            session.cleanup();
          }
        });
        onSuccess?.();
        return true;
      } catch (error) {
        logger.warn('WebSocket send threw synchronously; cleaning up client', {
          matchId,
          error: error instanceof Error ? error.message : String(error),
        });
        session.cleanup();
        return false;
      }
    };

    const safeSendFrame = (payload: string, seq: number): boolean => {
      return safeSendRaw(payload, () => {
        lastDeliveredSeq = seq;
      });
    };

    const deliverBallRecord = (ball: SerializedBall): boolean => {
      if (ball.seq <= lastDeliveredSeq) {
        return true;
      }
      return safeSendFrame(toBallEventPayload(ball), ball.seq);
    };

    const deliverBufferedEvent = (event: BallBroadcastEvent): boolean => {
      if (event.seq <= lastDeliveredSeq) {
        return true;
      }
      return safeSendFrame(serializeStreamEvent(event), event.seq);
    };

    const flushAuxEvents = (): void => {
      while (pendingAuxEvents.length > 0 && !isClosed()) {
        const nextAux = pendingAuxEvents.shift()!;
        if (!safeSendRaw(serializeStreamEvent(nextAux))) {
          return;
        }
      }
    };

    const drainContiguousBuffer = (): boolean => {
      if (bufferedEvents.length === 0) {
        return true;
      }

      bufferedEvents.sort((a, b) => a.seq - b.seq);

      while (bufferedEvents.length > 0 && !isClosed()) {
        const next = bufferedEvents[0]!;
        if (next.seq <= lastDeliveredSeq) {
          bufferedEvents.shift();
          continue;
        }
        if (next.seq > lastDeliveredSeq + 1) {
          // Gap detected: reconcile from authoritative PostgreSQL history.
          return false;
        }
        bufferedEvents.shift();
        if (!deliverBufferedEvent(next)) {
          return true;
        }
      }

      return true;
    };

    const reconcileGap = async (): Promise<void> => {
      if (reconciling || isClosed()) {
        return;
      }
      reconciling = true;
      try {
        while (!isClosed()) {
          const catchUpBalls = await getMatchBallsSince(matchId, lastDeliveredSeq);
          if (isClosed()) {
            return;
          }
          for (const ball of catchUpBalls) {
            if (!deliverBallRecord(ball)) {
              return;
            }
          }
          if (drainContiguousBuffer()) {
            break;
          }
          if (catchUpBalls.length === 0 && bufferedEvents.length > 0) {
            bufferedEvents.sort((a, b) => a.seq - b.seq);
            for (const pending of bufferedEvents) {
              if (!deliverBufferedEvent(pending)) {
                return;
              }
            }
            bufferedEvents = [];
            break;
          }
        }
      } catch (error) {
        logger.error('WebSocket gap reconciliation failed', {
          matchId,
          lastDeliveredSeq,
          error: error instanceof Error ? error.message : String(error),
        });
        session.cleanup();
        sendErrorAndClose(socket, 1011, 'STREAM_ERROR', 'Failed to synchronize match stream');
      } finally {
        reconciling = false;
        if (phase === 'live') {
          flushAuxEvents();
        }
      }
    };

    const onStreamEvent = (event: MatchStreamEvent): void => {
      if (isClosed()) {
        return;
      }

      if (event.type !== 'ball') {
        if (phase === 'replaying' || reconciling) {
          pendingAuxEvents.push(event);
          return;
        }
        safeSendRaw(serializeStreamEvent(event));
        return;
      }

      if (phase === 'replaying' || reconciling) {
        bufferedEvents.push(event);
        return;
      }

      if (event.seq <= lastDeliveredSeq) {
        return;
      }

      if (event.seq === lastDeliveredSeq + 1) {
        safeSendFrame(serializeStreamEvent(event), event.seq);
        return;
      }

      // Rare concurrent out-of-order live event: buffer and reconcile from PostgreSQL.
      bufferedEvents.push(event);
      void reconcileGap();
    };

    socket.on('pong', () => {
      session.isAlive = true;
    });

    socket.on('message', () => {
      // WebSocket stream is strictly server-to-client; ignore client payloads and warn safely.
      safeSendRaw(
        JSON.stringify({
          type: 'error',
          code: 'READ_ONLY_STREAM',
          message: 'WebSocket stream is read-only; publish chat via authenticated REST API',
        })
      );
    });

    socket.on('error', (error) => {
      logger.warn('WebSocket client error', {
        matchId,
        error: error.message,
      });
      session.cleanup();
    });

    socket.on('close', () => {
      session.cleanup();
    });

    // Subscribe to live match events BEFORE querying historical replay to prevent race gaps.
    unsubscribe = eventBus.subscribeMatchStream(matchId, onStreamEvent);

    void (async () => {
      try {
        await ensureMatchExists(matchId);
        if (isClosed()) {
          return;
        }

        const history = await getMatchBallsSince(matchId, since);
        if (isClosed()) {
          return;
        }

        for (const ball of history) {
          if (!deliverBallRecord(ball)) {
            return;
          }
        }

        if (!drainContiguousBuffer()) {
          await reconcileGap();
          if (isClosed()) {
            return;
          }
        }

        phase = 'live';
        flushAuxEvents();
        logger.debug('WebSocket client transitioned to live stream', {
          matchId,
          since,
          lastDeliveredSeq,
          remoteAddress: request.socket.remoteAddress,
        });
      } catch (error) {
        if (isClosed()) {
          return;
        }
        session.cleanup();
        if (error instanceof AppError && error.statusCode === 404) {
          sendErrorAndClose(socket, 4004, error.code, error.message);
        } else {
          logger.error('WebSocket replay initialization failed', {
            matchId,
            since,
            error: error instanceof Error ? error.message : String(error),
          });
          sendErrorAndClose(socket, 1011, 'STREAM_ERROR', 'Failed to initialize match stream');
        }
      }
    })();
  });

  wss.on('error', (error) => {
    logger.error('WebSocket server error', { error: error.message });
  });

  wss.on('close', () => {
    clearInterval(heartbeatTimer);
    for (const session of [...sessions]) {
      session.cleanup();
    }
  });

  return wss;
}

/**
 * Gracefully close all active WebSocket clients and shut down the WebSocketServer.
 */
export function closeWebSocketServer(wss: WebSocketServer): Promise<void> {
  return new Promise((resolve) => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        client.close(1001, 'Server shutting down');
      }
    }

    wss.close(() => {
      logger.info('WebSocket server closed');
      resolve();
    });
  });
}
