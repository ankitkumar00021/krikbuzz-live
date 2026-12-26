import { Award, Medal, User } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { MatchSubNav } from '../components/MatchSubNav';
import { EmptyState, ErrorBanner, PageSkeleton } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh';
import { useMatchStream } from '../hooks/useMatchStream';
import { extractApiError, fetchLeaderboard } from '../services/api';
import type { LeaderboardResponse, SerializedBall } from '../types/api';

export function LeaderboardPage() {
  const { id } = useParams<{ id: string }>();
  const matchId = id ?? 'demo';
  const { user } = useAuth();

  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeaderboard = useCallback(async () => {
    setError(null);
    try {
      const res = await fetchLeaderboard(matchId);
      setData(res);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load leaderboard').message);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    setLoading(true);
    void loadLeaderboard();
  }, [loadLeaderboard]);

  const refreshLeaderboard = useCoalescedRefresh(() => {
    void fetchLeaderboard(matchId)
      .then((res) => setData(res))
      .catch(() => {});
  }, 200);

  const handleBallReceived = useCallback(
    (ball: SerializedBall) => {
      // Refresh when an over finishes or a wicket/innings ends (coalesced across WS replay bursts)
      if ((ball.isLegalDelivery && ball.ballNumber === 6) || ball.isWicket) {
        refreshLeaderboard();
      }
    },
    [refreshLeaderboard]
  );

  const stream = useMatchStream({
    matchId,
    enabled: Boolean(matchId),
    onBallReceived: handleBallReceived,
  });

  if (loading) {
    return <PageSkeleton label="Loading leaderboard..." />;
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <MatchSubNav matchId={matchId} />
        <ErrorBanner
          title="Unable to load leaderboard"
          message={error ?? 'Leaderboard unavailable'}
          onRetry={loadLeaderboard}
        />
      </div>
    );
  }

  const currentUserEntry = user
    ? data.leaderboard.find((entry) => entry.userId === user.id) ?? null
    : null;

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

      {/* Current User Position Highlight */}
      {user && (
        <section
          aria-label="Your leaderboard position"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3.5 text-sm text-blue-950"
        >
          <div className="flex items-center gap-2.5">
            <User className="h-4.5 w-4.5 text-blue-600" aria-hidden="true" />
            {currentUserEntry ? (
              <span>
                Your Position: <strong className="tabular-nums">#{currentUserEntry.rank}</strong>{' '}
                with <strong className="tabular-nums">{currentUserEntry.totalPoints} pts</strong>
              </span>
            ) : (
              <span>
                You do not have scored predictions on the Cycle #{data.cycle} leaderboard yet.
              </span>
            )}
          </div>
          {currentUserEntry && (
            <span className="text-xs font-medium text-blue-800 tabular-nums">
              {currentUserEntry.exactPredictions} exact · {currentUserEntry.adjacentPredictions}{' '}
              adjacent · {currentUserEntry.incorrectPredictions} missed
            </span>
          )}
        </section>
      )}

      <section
        aria-label="Fan leaderboard table"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h1 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Award className="h-5 w-5 text-amber-500" aria-hidden="true" />
            Match Leaderboard — {matchId}
          </h1>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            Cycle #{data.cycle} · Updates automatically on over completion
          </span>
        </div>

        {data.leaderboard.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={<Medal className="h-5 w-5" />}
              title="No scored predictions yet"
              description="Standings will appear here as soon as predicted overs complete."
            />
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pr-3">Rank</th>
                  <th className="py-2.5 pr-3">Fan</th>
                  <th className="py-2.5 text-right">Points</th>
                  <th className="py-2.5 text-right">Exact</th>
                  <th className="py-2.5 text-right">Adjacent</th>
                  <th className="py-2.5 text-right">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {data.leaderboard.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  const accuracyPct =
                    entry.scoredPredictions > 0
                      ? Math.round(
                          ((entry.exactPredictions + entry.adjacentPredictions) /
                            entry.scoredPredictions) *
                            100
                        )
                      : 0;

                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? 'bg-blue-50/70 font-semibold' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 pr-3 font-bold text-slate-900">#{entry.rank}</td>
                      <td className="py-3 pr-3 text-slate-900">
                        {entry.displayName}
                        {isMe && (
                          <span className="ml-2 rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            YOU
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-right font-bold text-emerald-700">
                        {entry.totalPoints}
                      </td>
                      <td className="py-3 text-right text-slate-700">{entry.exactPredictions}</td>
                      <td className="py-3 text-right text-slate-700">
                        {entry.adjacentPredictions}
                      </td>
                      <td className="py-3 text-right text-slate-600">
                        {accuracyPct}% ({entry.scoredPredictions})
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
