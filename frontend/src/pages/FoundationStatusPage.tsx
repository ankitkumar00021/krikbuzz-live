import { Activity, CheckCircle2, ServerCrash } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchHealthStatus } from '../services/api';

type HealthState = 'checking' | 'ok' | 'unreachable';

export function FoundationStatusPage() {
  const [healthState, setHealthState] = useState<HealthState>('checking');

  useEffect(() => {
    let active = true;

    fetchHealthStatus()
      .then((data) => {
        if (!active) return;
        setHealthState(data.status === 'ok' ? 'ok' : 'unreachable');
      })
      .catch(() => {
        if (!active) return;
        setHealthState('unreachable');
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900/80 p-6 shadow-lg">
        <div className="flex items-center gap-3">
          <Activity className="h-6 w-6 text-emerald-400" />
          <div>
            <h1 className="text-lg font-semibold text-white">Krikbuzz Live</h1>
            <p className="text-sm text-slate-400">Phase 1 Foundation Shell</p>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-4 py-3 text-sm">
          <span className="text-slate-300">Backend API Health</span>
          {healthState === 'checking' && (
            <span className="text-slate-400">Checking...</span>
          )}
          {healthState === 'ok' && (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              ok
            </span>
          )}
          {healthState === 'unreachable' && (
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-400">
              <ServerCrash className="h-4 w-4" />
              unreachable
            </span>
          )}
        </div>
      </section>
    </main>
  );
}
