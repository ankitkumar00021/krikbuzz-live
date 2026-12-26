import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { WsConnectionStatus } from '../hooks/useMatchStream';

export function ConnectionBanner({
  status,
  reconnectAttempt,
  lastSeq,
  errorMessage,
  onReconnect,
}: {
  status: WsConnectionStatus;
  reconnectAttempt: number;
  lastSeq: number;
  errorMessage: string | null;
  onReconnect: () => void;
}) {
  if (status === 'connected') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-700/60 bg-emerald-950 px-3.5 py-2 text-xs text-emerald-100 shadow-xs"
      >
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          <Wifi className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          <span className="font-medium">Live stream connected</span>
        </div>
        <span className="font-mono text-[11px] text-emerald-300/90 tabular-nums">
          seq #{lastSeq}
        </span>
      </div>
    );
  }

  const isReconnecting = status === 'reconnecting' || status === 'connecting';

  return (
    <div
      role="status"
      aria-live="assertive"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-700/60 bg-amber-950 px-3.5 py-2.5 text-xs text-amber-100 shadow-xs"
    >
      <div className="flex items-center gap-2">
        {isReconnecting ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-300" aria-hidden="true" />
        ) : (
          <WifiOff className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
        )}
        <span>
          {isReconnecting
            ? `Connection lost — reconnecting (attempt ${reconnectAttempt || 1}) from seq #${lastSeq}...`
            : errorMessage ?? `Connection lost at seq #${lastSeq}.`}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] text-amber-200/80 tabular-nums">
          last seq #{lastSeq}
        </span>
        <button
          type="button"
          onClick={onReconnect}
          className="inline-flex items-center gap-1 rounded-md border border-amber-300/40 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-400/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Reconnect
        </button>
      </div>
    </div>
  );
}
