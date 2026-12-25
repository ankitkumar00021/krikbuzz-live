import type { SerializedBall } from '../services/match.service';
import { logger } from '../utils/logger';

export interface BallBroadcastEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  ball: SerializedBall;
}

export type BallEventListener = (event: BallBroadcastEvent) => void;

/**
 * Abstraction for match event distribution.
 * Can be backed by Redis Pub/Sub in multi-instance deployments without changing callers.
 */
export interface MatchEventBus {
  publishBall(event: BallBroadcastEvent): void;
  subscribeMatch(matchId: string, listener: BallEventListener): () => void;
  subscriberCount(matchId?: string): number;
  clear(): void;
}

export class InMemoryMatchEventBus implements MatchEventBus {
  private readonly subscribers = new Map<string, Set<BallEventListener>>();

  /**
   * Publish a committed ball event to all current subscribers of the target match.
   */
  public publishBall(event: BallBroadcastEvent): void {
    const listeners = this.subscribers.get(event.matchId);
    if (!listeners || listeners.size === 0) {
      return;
    }

    // Snapshot listeners so unsubscribes during iteration cannot skip subscribers.
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        logger.error('Match event subscriber threw an error', {
          matchId: event.matchId,
          seq: event.seq,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  /**
   * Subscribe a listener to committed ball events for a specific match.
   * Returns an idempotent unsubscribe function.
   */
  public subscribeMatch(matchId: string, listener: BallEventListener): () => void {
    let listeners = this.subscribers.get(matchId);
    if (!listeners) {
      listeners = new Set<BallEventListener>();
      this.subscribers.set(matchId, listeners);
    }

    listeners.add(listener);

    return () => {
      const current = this.subscribers.get(matchId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.subscribers.delete(matchId);
      }
    };
  }

  /**
   * Return the number of active subscribers for one match or across all matches.
   */
  public subscriberCount(matchId?: string): number {
    if (matchId !== undefined) {
      return this.subscribers.get(matchId)?.size ?? 0;
    }

    let total = 0;
    for (const listeners of this.subscribers.values()) {
      total += listeners.size;
    }
    return total;
  }

  /**
   * Remove all active subscriptions.
   */
  public clear(): void {
    this.subscribers.clear();
  }
}

export const matchEventBus: MatchEventBus = new InMemoryMatchEventBus();
