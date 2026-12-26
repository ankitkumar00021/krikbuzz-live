import { useCallback, useEffect, useRef } from 'react';

/**
 * Coalesces rapid bursts of triggers (such as initial WebSocket historical replay)
 * into a single trailing refresh call and clears any pending timer on unmount.
 */
export function useCoalescedRefresh(callback: () => void, delayMs = 200): () => void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      callbackRef.current();
    }, delayMs);
  }, [delayMs]);
}
