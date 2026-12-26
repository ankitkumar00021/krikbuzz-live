import { ShieldAlert, Sparkles, UserCheck, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { BallChip } from '../components/BallChip';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { MatchSubNav } from '../components/MatchSubNav';
import { ScorecardHeader } from '../components/ScorecardHeader';
import { EmptyState, ErrorBanner, PageSkeleton } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh';
import { useMatchStream } from '../hooks/useMatchStream';
import { extractApiError, fetchMatchById, simulateMatchDelivery } from '../services/api';
import type { MatchSummary } from '../types/api';
import { deriveLiveMatchDetails } from '../utils/cricketStats';

const ADMIN_OUTCOMES = [
  'DOT',
  'SINGLE',
  'TWO',
  'FOUR',
  'SIX',
  'WICKET',
  'WIDE',
  'NO_BALL',
] as const;

export function LiveMatchPage() {
  const { id } = useParams<{ id: string }>();
  const matchId = id ?? 'demo';
  const { user } = useAuth();

  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const loadMatch = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchMatchById(matchId);
      setMatch(data);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load match').message);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    setLoading(true);
    void loadMatch();
  }, [loadMatch]);

  const handleBallReceived = useCoalescedRefresh(() => {
    void fetchMatchById(matchId)
      .then((updated) => setMatch(updated))
      .catch(() => {});
  }, 200);

  const stream = useMatchStream({
    matchId,
    enabled: Boolean(matchId),
    onBallReceived: handleBallReceived,
  });

  const liveDetails = useMemo(() => {
    if (!match) return null;
    return deriveLiveMatchDetails(match, stream.balls);
  }, [match, stream.balls]);

  const handleAdminSimulate = async (outcome?: string) => {
    setSimulating(true);
    setSimError(null);
    try {
      const res = await simulateMatchDelivery(matchId, outcome);
      setMatch(res.match);
    } catch (err) {
      setSimError(extractApiError(err, 'Simulation failed').message);
    } finally {
      setSimulating(false);
    }
  };

  if (loading) {
    return <PageSkeleton label="Loading live match centre..." />;
  }

  if (error || !match || !liveDetails) {
    return (
      <div className="space-y-4">
        <MatchSubNav matchId={matchId} />
        <ErrorBanner
          title="Could not load match"
          message={error ?? 'Match unavailable'}
          onRetry={loadMatch}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <MatchSubNav matchId={matchId} />

      <ConnectionBanner
        status={stream.connectionStatus}
        reconnectAttempt={stream.reconnectAttempt}
        lastSeq={stream.lastSeq}
        errorMessage={stream.errorMessage}
        onReconnect={stream.reconnectNow}
      />

      <ScorecardHeader match={match} />

      {/* Role-aware Admin Manual Simulator Controls */}
      {user?.role === 'ADMIN' && (
        <section
          aria-label="Admin simulation controls"
          className="rounded-xl border border-amber-200 bg-amber-50/80 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <span>Admin Controls — Manual Delivery Simulation</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ADMIN_OUTCOMES.map((outcome) => (
                <button
                  key={outcome}
                  type="button"
                  disabled={simulating}
                  onClick={() => void handleAdminSimulate(outcome)}
                  className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                >
                  {outcome}
                </button>
              ))}
            </div>
          </div>
          {simError && <p className="mt-2 text-xs text-rose-700">{simError}</p>}
        </section>
      )}

      {/* Crease & Current Over Grid */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Batsmen & Bowler */}
        <section
          aria-label="Active players and partnership"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <UserCheck className="h-4 w-4 text-blue-600" aria-hidden="true" />
              At the Crease & Current Bowler
            </h2>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 tabular-nums">
              <Users className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              Partnership:{' '}
              <strong className="text-slate-900">
                {liveDetails.partnership.runs} ({liveDetails.partnership.balls})
              </strong>
            </div>
          </div>

          {liveDetails.activeBatters.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="pb-2">Batter</th>
                    <th className="pb-2 text-right">R</th>
                    <th className="pb-2 text-right">B</th>
                    <th className="pb-2 text-right">4s</th>
                    <th className="pb-2 text-right">6s</th>
                    <th className="pb-2 text-right">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {liveDetails.activeBatters.map((batter) => (
                    <tr key={batter.name}>
                      <td className="py-2.5 font-medium text-slate-900">
                        {batter.name}
                        {batter.isOnStrike && (
                          <span className="ml-1.5 font-bold text-emerald-600" aria-label="on strike">
                            *
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right font-semibold text-slate-900">
                        {batter.runs}
                      </td>
                      <td className="py-2.5 text-right text-slate-600">{batter.balls}</td>
                      <td className="py-2.5 text-right text-slate-600">{batter.fours}</td>
                      <td className="py-2.5 text-right text-slate-600">{batter.sixes}</td>
                      <td className="py-2.5 text-right text-slate-600">{batter.strikeRate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              Active batter stats will populate once the first ball of this innings is bowled.
            </p>
          )}

          {liveDetails.currentBowler && (
            <div className="mt-4 rounded-lg border border-slate-100 bg-slate-50 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Current Bowler
                  </span>
                  <p className="font-semibold text-slate-900">{liveDetails.currentBowler.name}</p>
                </div>
                <div className="flex gap-5 text-xs text-slate-600 sm:text-sm">
                  <span>
                    O: <strong className="text-slate-900">{liveDetails.currentBowler.overs}</strong>
                  </span>
                  <span>
                    R:{' '}
                    <strong className="text-slate-900">
                      {liveDetails.currentBowler.runsConceded}
                    </strong>
                  </span>
                  <span>
                    W:{' '}
                    <strong className="text-slate-900">{liveDetails.currentBowler.wickets}</strong>
                  </span>
                  <span>
                    Econ:{' '}
                    <strong className="text-slate-900">{liveDetails.currentBowler.economy}</strong>
                  </span>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Current Over & Recent Deliveries */}
        <section
          aria-label="Current over and recent deliveries"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <h2 className="border-b border-slate-100 pb-3 text-sm font-semibold text-slate-900">
            Over {liveDetails.currentOverNumber} & Recent Balls
          </h2>

          <div className="mt-4 space-y-4">
            <div>
              <span className="text-xs font-medium text-slate-500">
                Current Over (Over {liveDetails.currentOverNumber})
              </span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {liveDetails.currentOverBalls.length > 0 ? (
                  liveDetails.currentOverBalls.map((ball) => <BallChip key={ball.id} ball={ball} />)
                ) : (
                  <span className="text-xs text-slate-400">New over starting</span>
                )}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-slate-500">Last 12 Deliveries</span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {liveDetails.recentBalls.length > 0 ? (
                  liveDetails.recentBalls.map((ball) => <BallChip key={ball.id} ball={ball} />)
                ) : (
                  <span className="text-xs text-slate-400">No deliveries yet</span>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Ball-by-Ball & AI Commentary Feed */}
      <section
        aria-label="Ball by ball commentary"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Sparkles className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Ball-by-Ball & AI Commentary
          </h2>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {liveDetails.cycleBalls.length} deliveries in cycle #{match.currentCycle}
          </span>
        </div>

        {liveDetails.cycleBalls.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={<Sparkles className="h-5 w-5" />}
              title="No deliveries recorded yet"
              description="Live ball-by-ball updates and AI commentary will stream here automatically."
            />
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {[...liveDetails.cycleBalls].reverse().map((ball) => (
              <li
                key={ball.id}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <div className="flex flex-col items-center gap-1 pt-0.5">
                    <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                      {ball.overLabel}
                    </span>
                    <BallChip ball={ball} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">
                        {ball.bowlerName} to {ball.batsmanName}
                      </span>
                      <span>•</span>
                      <span className="tabular-nums">
                        Score {ball.totalRuns}/{ball.totalWickets}
                      </span>
                      {ball.commentarySource && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            ball.commentarySource === 'ai'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {ball.commentarySource === 'ai' ? 'AI Commentary' : 'Live Feed'}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-800">
                      {ball.commentary ??
                        `${ball.bowlerName} to ${ball.batsmanName}, ${ball.totalRunsOnBall} run(s).`}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                  seq #{ball.seq}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
