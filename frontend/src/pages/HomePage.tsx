import {
  ArrowRight,
  Award,
  MessageSquare,
  Radio,
  Sparkles,
  Target,
  Tv,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BallChip } from '../components/BallChip';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { EmptyState, ErrorBanner, PageSkeleton } from '../components/Skeleton';
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh';
import { useMatchStream } from '../hooks/useMatchStream';
import { fetchMatchBalls, fetchMatches } from '../services/api';
import type { MatchSummary, SerializedBall } from '../types/api';

export function HomePage() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [featuredBalls, setFeaturedBalls] = useState<SerializedBall[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const featuredMatch =
    matches.find((m) => m.id === 'demo') ?? matches[0] ?? null;
  const featuredId = featuredMatch?.id ?? '';

  const loadMatches = useCallback(async () => {
    setError(null);
    try {
      const list = await fetchMatches();
      setMatches(list);

      const primary = list.find((m) => m.id === 'demo') ?? list[0];
      if (primary) {
        const balls = await fetchMatchBalls(primary.id, 0);
        setFeaturedBalls(balls.filter((b) => b.cycle === primary.currentCycle));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load matches');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const refreshMatches = useCoalescedRefresh(() => {
    void fetchMatches()
      .then((updated) => setMatches(updated))
      .catch(() => {
        // Non-fatal: WebSocket still displays live ball stream
      });
  }, 200);

  const stream = useMatchStream({
    matchId: featuredId,
    initialBalls: featuredBalls,
    enabled: Boolean(featuredId),
    onBallReceived: refreshMatches,
  });

  const { seedInitialBalls } = stream;
  useEffect(() => {
    if (featuredBalls.length > 0 && stream.balls.length === 0) {
      seedInitialBalls(featuredBalls);
    }
  }, [featuredBalls, seedInitialBalls, stream.balls.length]);

  if (loading) {
    return <PageSkeleton label="Loading Krikbuzz Live dashboard..." />;
  }

  if (error) {
    return <ErrorBanner title="Failed to load match centre" message={error} onRetry={loadMatches} />;
  }

  if (!featuredMatch) {
    return (
      <EmptyState
        icon={<Tv className="h-6 w-6" />}
        title="No matches scheduled"
        description="No active or upcoming cricket matches were returned by the backend."
      />
    );
  }

  const activeBalls = stream.balls.filter(
    (b) => b.cycle === featuredMatch.currentCycle
  );
  const recentBalls = activeBalls.slice(-8).reverse();
  const latestBall = activeBalls[activeBalls.length - 1] ?? null;
  const battingTeam =
    featuredMatch.currentInnings === 1 ? featuredMatch.teamA : featuredMatch.teamB;
  const otherTeam =
    featuredMatch.currentInnings === 1 ? featuredMatch.teamB : featuredMatch.teamA;

  return (
    <div className="space-y-6">
      {/* Broadcast Hero */}
      <section
        aria-label="Featured live match"
        className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0B1220] text-white shadow-sm"
      >
        <div className="border-b border-slate-800 px-5 py-3.5 sm:px-6">
          <ConnectionBanner
            status={stream.connectionStatus}
            reconnectAttempt={stream.reconnectAttempt}
            lastSeq={stream.lastSeq}
            errorMessage={stream.errorMessage}
            onReconnect={stream.reconnectNow}
          />
        </div>

        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-400">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                  <Radio className="h-3 w-3 animate-pulse" aria-hidden="true" />
                  {featuredMatch.status}
                </span>
                <span>{featuredMatch.format}</span>
                {featuredMatch.venue && (
                  <>
                    <span aria-hidden="true">•</span>
                    <span>{featuredMatch.venue}</span>
                  </>
                )}
              </div>
              <h1 className="mt-2 text-xl font-bold tracking-tight text-white sm:text-2xl">
                {featuredMatch.title}
              </h1>
            </div>

            <Link
              to={`/matches/${featuredMatch.id}`}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
            >
              Open Live Match Centre
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-blue-500/30 bg-[#111A2E] p-4 md:col-span-2">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-400">
                    Batting • Innings {featuredMatch.currentInnings}
                  </span>
                  <p className="mt-1 text-base font-semibold text-white">
                    {battingTeam.name} ({battingTeam.shortName})
                  </p>
                  <p className="mt-2 text-3xl font-bold tracking-tight text-white tabular-nums">
                    {battingTeam.score}/{battingTeam.wickets}
                    <span className="ml-2 text-sm font-medium text-slate-300">
                      ({battingTeam.overs} / {featuredMatch.maxOvers} ov)
                    </span>
                  </p>
                </div>

                <div className="flex flex-col justify-between border-t border-slate-800 pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Bowling
                    </span>
                    <p className="mt-1 text-sm font-medium text-slate-200">
                      {otherTeam.name} ({otherTeam.shortName}):{' '}
                      <span className="tabular-nums text-white">
                        {otherTeam.score}/{otherTeam.wickets} ({otherTeam.overs} ov)
                      </span>
                    </p>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-300 tabular-nums">
                    <span>
                      Run Rate:{' '}
                      <strong className="text-emerald-300">
                        {battingTeam.runRate.toFixed(2)}
                      </strong>
                    </span>
                    <span>
                      Deliveries: <strong className="text-white">{featuredMatch.totalBalls}</strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-slate-800 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-400">Recent Balls</span>
                  <div className="flex flex-wrap gap-1.5">
                    {recentBalls.length > 0 ? (
                      recentBalls.map((ball) => <BallChip key={ball.id} ball={ball} />)
                    ) : (
                      <span className="text-xs text-slate-400">Awaiting first delivery</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  Latest Commentary
                </span>
                {latestBall ? (
                  <div className="mt-2 space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                      <span>Over {latestBall.overLabel}</span>
                      <span>Seq #{latestBall.seq}</span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-100">
                      {latestBall.commentary ??
                        `${latestBall.bowlerName} to ${latestBall.batsmanName}, ${latestBall.totalRunsOnBall} run(s).`}
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-slate-400">
                    Commentary will appear as deliveries are recorded.
                  </p>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-800 pt-3 text-xs">
                <Link
                  to={`/matches/${featuredMatch.id}/predictions`}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 font-medium text-slate-100 transition hover:bg-slate-800"
                >
                  <Target className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                  Predict Over
                </Link>
                <Link
                  to={`/matches/${featuredMatch.id}/ask`}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 font-medium text-slate-100 transition hover:bg-slate-800"
                >
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  Ask Match
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Quick Match Navigation & All Matches */}
      <section aria-label="Match centre shortcuts" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to={`/matches/${featuredMatch.id}`}
          className="group rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300"
        >
          <div className="flex items-center justify-between">
            <Radio className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-slate-900">Live Broadcast Centre</h2>
          <p className="mt-1 text-xs text-slate-600">
            Real-time scorecard, batters, bowler, partnership, and AI commentary.
          </p>
        </Link>

        <Link
          to={`/matches/${featuredMatch.id}/predictions`}
          className="group rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300"
        >
          <div className="flex items-center justify-between">
            <Target className="h-5 w-5 text-blue-600" aria-hidden="true" />
            <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-slate-900">Over Predictions</h2>
          <p className="mt-1 text-xs text-slate-600">
            Lock pre-over run buckets (0-5, 6-10, 11+) and earn points.
          </p>
        </Link>

        <Link
          to={`/matches/${featuredMatch.id}/leaderboard`}
          className="group rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300"
        >
          <div className="flex items-center justify-between">
            <Award className="h-5 w-5 text-amber-600" aria-hidden="true" />
            <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-slate-900">Fan Leaderboard</h2>
          <p className="mt-1 text-xs text-slate-600">
            Live standings ranked by total points and prediction accuracy.
          </p>
        </Link>

        <Link
          to={`/matches/${featuredMatch.id}/chat`}
          className="group rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300"
        >
          <div className="flex items-center justify-between">
            <MessageSquare className="h-5 w-5 text-blue-600" aria-hidden="true" />
            <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-slate-900">Moderated Fan Chat</h2>
          <p className="mt-1 text-xs text-slate-600">
            Real-time match discussion protected by AI moderation and rate limits.
          </p>
        </Link>
      </section>

      {/* Matches Directory */}
      <section aria-label="Available matches" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">All Active & Scheduled Matches</h2>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {matches.length} match{matches.length === 1 ? '' : 'es'}
          </span>
        </div>
        <div className="mt-3 divide-y divide-slate-100">
          {matches.map((match) => (
            <div
              key={match.id}
              className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                    {match.id}
                  </span>
                  <span className="text-sm font-semibold text-slate-900">{match.title}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">
                  {match.teamA.shortName} {match.teamA.score}/{match.teamA.wickets} ({match.teamA.overs} ov)
                  {' vs '}
                  {match.teamB.shortName} {match.teamB.score}/{match.teamB.wickets} ({match.teamB.overs} ov)
                </p>
              </div>
              <Link
                to={`/matches/${match.id}`}
                className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 sm:self-center"
              >
                Watch Live
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
