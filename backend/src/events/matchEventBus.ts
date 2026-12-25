import type { SerializedBall } from '../services/match.service';
import { logger } from '../utils/logger';

export interface BallBroadcastEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  ball: SerializedBall;
}

export interface CommentaryBroadcastEvent {
  type: 'commentary';
  matchId: string;
  ballId: string;
  seq: number;
  commentary: string;
  source: 'ai' | 'fallback';
}

export interface SerializedChatMessage {
  id: string;
  matchId: string;
  userId: string;
  username: string;
  displayName: string | null;
  type: 'USER' | 'SYSTEM' | 'MODERATOR';
  text: string;
  createdAt: Date;
}

export interface ChatBroadcastEvent {
  type: 'chat';
  matchId: string;
  message: SerializedChatMessage;
}

export type MatchStreamEvent =
  | BallBroadcastEvent
  | CommentaryBroadcastEvent
  | ChatBroadcastEvent;

export type BallEventListener = (event: BallBroadcastEvent) => void;
export type MatchStreamListener = (event: MatchStreamEvent) => void;

/**
 * Abstraction for match event distribution.
 * Can be backed by Redis Pub/Sub in multi-instance deployments without changing callers.
 */
export interface MatchEventBus {
  publishBall(event: BallBroadcastEvent): void;
  publishCommentary(event: CommentaryBroadcastEvent): void;
  publishChat(event: ChatBroadcastEvent): void;
  subscribeMatch(matchId: string, listener: BallEventListener): () => void;
  subscribeMatchStream(matchId: string, listener: MatchStreamListener): () => void;
  subscriberCount(matchId?: string): number;
  clear(): void;
}

export class InMemoryMatchEventBus implements MatchEventBus {
  private readonly ballSubscribers = new Map<string, Set<BallEventListener>>();
  private readonly streamSubscribers = new Map<string, Set<MatchStreamListener>>();

  public publishBall(event: BallBroadcastEvent): void {
    const ballListeners = this.ballSubscribers.get(event.matchId);
    if (ballListeners && ballListeners.size > 0) {
      for (const listener of [...ballListeners]) {
        try {
          listener(event);
        } catch (error) {
          logger.error('Match ball subscriber threw an error', {
            matchId: event.matchId,
            seq: event.seq,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    this.dispatchStreamEvent(event);
  }

  public publishCommentary(event: CommentaryBroadcastEvent): void {
    this.dispatchStreamEvent(event);
  }

  public publishChat(event: ChatBroadcastEvent): void {
    this.dispatchStreamEvent(event);
  }

  private dispatchStreamEvent(event: MatchStreamEvent): void {
    const listeners = this.streamSubscribers.get(event.matchId);
    if (!listeners || listeners.size === 0) {
      return;
    }

    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        logger.error('Match stream subscriber threw an error', {
          matchId: event.matchId,
          type: event.type,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  public subscribeMatch(matchId: string, listener: BallEventListener): () => void {
    return this.addListener(this.ballSubscribers, matchId, listener);
  }

  public subscribeMatchStream(matchId: string, listener: MatchStreamListener): () => void {
    return this.addListener(this.streamSubscribers, matchId, listener);
  }

  private addListener<T>(
    store: Map<string, Set<T>>,
    matchId: string,
    listener: T
  ): () => void {
    let listeners = store.get(matchId);
    if (!listeners) {
      listeners = new Set<T>();
      store.set(matchId, listeners);
    }

    listeners.add(listener);

    return () => {
      const current = store.get(matchId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        store.delete(matchId);
      }
    };
  }

  public subscriberCount(matchId?: string): number {
    if (matchId !== undefined) {
      return (
        (this.ballSubscribers.get(matchId)?.size ?? 0) +
        (this.streamSubscribers.get(matchId)?.size ?? 0)
      );
    }

    let total = 0;
    for (const listeners of this.ballSubscribers.values()) {
      total += listeners.size;
    }
    for (const listeners of this.streamSubscribers.values()) {
      total += listeners.size;
    }
    return total;
  }

  public clear(): void {
    this.ballSubscribers.clear();
    this.streamSubscribers.clear();
  }
}

export const matchEventBus: MatchEventBus = new InMemoryMatchEventBus();
