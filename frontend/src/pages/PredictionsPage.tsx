import { CheckCircle2, Clock, Lock, ShieldAlert, Target, XCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { MatchSubNav } from '../components/MatchSubNav';
import { ScorecardHeader } from '../components/ScorecardHeader';
import { EmptyState, ErrorBanner, PageSkeleton } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh';
import { useMatchStream } from '../hooks/useMatchStream';
import {
  extractApiError,
  fetchMatchById,
  fetchUserPredictions,
  submitOverPrediction,
} from '../services/api';
import type { MatchPrediction, MatchSummary, PredictionBucket } from '../types/api';

const BUCKETS: ReadonlyArray<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0 – 5 Runs', hint: 'Quiet / tight over' },
  { value: '6-10', label: '6 – 10 Runs', hint: 'Balanced scoring over' },
  { value: '11+', label: '11+ Runs', hint: 'Big / boundary-heavy over' },
];

export function PredictionsPage() {
  const { id } = useParams<{ id: string }>();
  const matchId = id ?? 'demo';
  const { user, isAuthenticated } = useAuth();

  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [predictions, setPredictions] = useState<MatchPrediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(1);
  const [selectedOver, setSelectedOver] = useState<number>(0);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const m = await fetchMatchById(matchId);
      setMatch(m);

      if (isAuthenticated) {
        const predRes = await fetchUserPredictions(matchId);
        setPredictions(predRes.predictions);
      } else {
        setPredictions([]);
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to load predictions').message);
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, matchId]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const handleBallReceived = useCoalescedRefresh(() => {
    void fetchMatchById(matchId)
      .then((m) => setMatch(m))
      .catch(() => {});
    if (isAuthenticated) {
      void fetchUserPredictions(matchId)
        .then((res) => setPredictions(res.predictions))
        .catch(() => {});
    }
  }, 200);

  const stream = useMatchStream({
    matchId,
    enabled: Boolean(matchId),
    onBallReceived: handleBallReceived,
  });

  // Compute recommended next open over when match loads
  const nextOpenTarget = useMemo(() => {
    if (!match) return { innings: 1 as const, over: 0 };
    const cycleBalls = stream.balls.filter((b) => b.cycle === match.currentCycle);
    const activeInnings = match.currentInnings;
    const activeTeam = activeInnings === 1 ? match.teamA : match.teamB;
    const currentOverIndex = Math.floor(activeTeam.legalBalls / 6);
    const currentOverStarted = cycleBalls.some(
      (b) => b.innings === activeInnings && b.overNumber >= currentOverIndex
    );

    if (!currentOverStarted && currentOverIndex < match.maxOvers) {
      return { innings: activeInnings, over: currentOverIndex };
    }
    if (currentOverIndex + 1 < match.maxOvers) {
      return { innings: activeInnings, over: currentOverIndex + 1 };
    }
    if (activeInnings === 1) {
      return { innings: 2 as const, over: 0 };
    }
    return { innings: activeInnings, over: Math.max(0, match.maxOvers - 1) };
  }, [match, stream.balls]);

  useEffect(() => {
    setSelectedInnings(nextOpenTarget.innings);
    setSelectedOver(nextOpenTarget.over);
  }, [nextOpenTarget.innings, nextOpenTarget.over]);

  const overLockState = useMemo(() => {
    if (!match) return { locked: true, reason: 'Match loading' };
    if (match.status === 'COMPLETED' || match.status === 'ABANDONED') {
      return { locked: true, reason: `Match is ${match.status.toLowerCase()}` };
    }
    if (selectedInnings < match.currentInnings) {
      return { locked: true, reason: `Innings ${selectedInnings} has already completed` };
    }
    const cycleBalls = stream.balls.filter((b) => b.cycle === match.currentCycle);
    const startedOrPassed = cycleBalls.some(
      (b) => b.innings === selectedInnings && b.overNumber >= selectedOver
    );
    const inningsLegalBalls =
      selectedInnings === 1 ? match.teamA.legalBalls : match.teamB.legalBalls;
    if (startedOrPassed || inningsLegalBalls > selectedOver * 6) {
      return {
        locked: true,
        reason: `Over ${selectedOver} (Innings ${selectedInnings}) is locked — play has already begun`,
      };
    }

    const alreadyPredicted = predictions.some(
      (p) => p.innings === selectedInnings && p.over === selectedOver
    );
    if (alreadyPredicted) {
      return {
        locked: true,
        reason: `You already predicted Innings ${selectedInnings}, Over ${selectedOver}`,
      };
    }

    return { locked: false, reason: null };
  }, [match, predictions, selectedInnings, selectedOver, stream.balls]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!match || overLockState.locked) return;

    setSubmitting(true);
    setSubmitFeedback(null);
    try {
      const created = await submitOverPrediction(matchId, {
        innings: selectedInnings,
        over: selectedOver,
        bucket: selectedBucket,
      });
      setPredictions((prev) => [...prev, created]);
      setSubmitFeedback({
        type: 'success',
        message: `Locked "${created.bucket}" for Innings ${created.innings}, Over ${created.over}.`,
      });
    } catch (err) {
      const apiErr = extractApiError(err, 'Failed to submit prediction');
      setSubmitFeedback({ type: 'error', message: apiErr.message });
      if (isAuthenticated) {
        void fetchUserPredictions(matchId)
          .then((res) => setPredictions(res.predictions))
          .catch(() => {});
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <PageSkeleton label="Loading prediction centre..." />;
  }

  if (error || !match) {
    return (
      <div className="space-y-4">
        <MatchSubNav matchId={matchId} />
        <ErrorBanner
          title="Unable to load predictions"
          message={error ?? 'Match unavailable'}
          onRetry={loadData}
        />
      </div>
    );
  }

  const totalPoints = predictions.reduce((sum, p) => sum + p.pointsAwarded, 0);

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

      <div className="grid gap-5 lg:grid-cols-5">
        {/* Prediction Composer */}
        <section
          aria-label="Submit over prediction"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Target className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Upcoming Over Prediction
            </h2>
            <span className="text-xs text-slate-500">Exact 10 · Adjacent 3</span>
          </div>

          {!isAuthenticated ? (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              <p className="font-medium text-slate-900">Sign in as a Fan to submit predictions</p>
              <p className="mt-1 text-xs text-slate-600">
                Predictions lock automatically before the first delivery of each over.
              </p>
              <div className="mt-3 flex gap-2">
                <Link
                  to="/login"
                  className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                >
                  Login
                </Link>
                <Link
                  to="/signup"
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  Create Fan Account
                </Link>
              </div>
            </div>
          ) : user?.role !== 'FAN' ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-semibold">Admin Account Restriction</p>
                <p className="mt-1">
                  Only FAN accounts can submit over predictions. Sign in with a FAN account to
                  participate in the leaderboard.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="pred-innings"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Innings
                  </label>
                  <select
                    id="pred-innings"
                    value={selectedInnings}
                    onChange={(e) => setSelectedInnings(Number(e.target.value) as 1 | 2)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value={1}>Innings 1</option>
                    <option value={2}>Innings 2</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="pred-over"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Target Over (0-indexed)
                  </label>
                  <select
                    id="pred-over"
                    value={selectedOver}
                    onChange={(e) => setSelectedOver(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                  >
                    {Array.from({ length: match.maxOvers }, (_, idx) => (
                      <option key={idx} value={idx}>
                        Over {idx} ({idx}.1–{idx}.6)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <fieldset>
                <legend className="text-xs font-semibold text-slate-700">
                  Select Run Bucket
                </legend>
                <div className="mt-2 grid gap-2">
                  {BUCKETS.map((bucket) => {
                    const active = selectedBucket === bucket.value;
                    return (
                      <button
                        key={bucket.value}
                        type="button"
                        onClick={() => setSelectedBucket(bucket.value)}
                        aria-pressed={active}
                        className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-950 ring-1 ring-blue-600'
                            : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <span className="block text-sm font-semibold">{bucket.label}</span>
                          <span className="block text-xs text-slate-500">{bucket.hint}</span>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                            active ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {bucket.value}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {overLockState.locked && overLockState.reason && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900"
                >
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>{overLockState.reason}</span>
                </div>
              )}

              {submitFeedback && (
                <div
                  role="status"
                  className={`rounded-lg border px-3 py-2.5 text-xs font-medium ${
                    submitFeedback.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  {submitFeedback.message}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || overLockState.locked}
                className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                {submitting
                  ? 'Submitting Prediction...'
                  : overLockState.locked
                    ? 'Over Locked'
                    : `Lock "${selectedBucket}" for Over ${selectedOver}`}
              </button>
            </form>
          )}
        </section>

        {/* User Predictions History & Earned Points */}
        <section
          aria-label="Your match predictions"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Your Cycle #{match.currentCycle} Predictions
            </h2>
            {isAuthenticated && (
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 tabular-nums">
                Earned: {totalPoints} pts
              </span>
            )}
          </div>

          {!isAuthenticated ? (
            <div className="mt-4">
              <EmptyState
                icon={<Target className="h-5 w-5" />}
                title="Sign in to track your predictions"
                description="Once logged in, all your pending, scored, and voided over predictions appear here in real time."
              />
            </div>
          ) : predictions.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title="No predictions submitted in this cycle"
                description="Pick an upcoming over on the left and select a run bucket before the first ball is bowled."
              />
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2">Target</th>
                    <th className="py-2">Pick</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Actual Runs</th>
                    <th className="py-2 text-right">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {predictions.map((pred) => (
                    <tr key={pred.id}>
                      <td className="py-2.5 font-medium text-slate-900">
                        Inn {pred.innings} · Over {pred.over}
                      </td>
                      <td className="py-2.5">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                          {pred.bucket}
                        </span>
                      </td>
                      <td className="py-2.5">
                        {pred.status === 'SCORED' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            SCORED
                          </span>
                        )}
                        {pred.status === 'PENDING' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            PENDING
                          </span>
                        )}
                        {pred.status === 'VOID' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            VOID
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right text-slate-700">
                        {pred.actualRuns !== null ? `${pred.actualRuns} runs` : '—'}
                      </td>
                      <td className="py-2.5 text-right font-semibold text-slate-900">
                        {pred.status === 'SCORED' ? `+${pred.pointsAwarded}` : '0'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
