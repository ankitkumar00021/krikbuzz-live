import { MapPin, Radio } from 'lucide-react';
import type { MatchSummary } from '../types/api';

function StatusBadge({ status }: { status: MatchSummary['status'] }) {
  if (status === 'LIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
        <Radio className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
        LIVE
      </span>
    );
  }
  if (status === 'INNINGS_BREAK') {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/30">
        INNINGS BREAK
      </span>
    );
  }
  if (status === 'COMPLETED') {
    return (
      <span className="inline-flex items-center rounded-full bg-blue-500/15 px-2.5 py-1 text-xs font-semibold text-blue-300 ring-1 ring-blue-500/30">
        COMPLETED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-200">
      {status}
    </span>
  );
}

export function ScorecardHeader({ match }: { match: MatchSummary }) {
  const battingTeam = match.currentInnings === 1 ? match.teamA : match.teamB;
  const bowlingTeam = match.currentInnings === 1 ? match.teamB : match.teamA;

  const runsNeeded =
    match.currentInnings === 2 && match.targetRuns !== null
      ? Math.max(0, match.targetRuns - match.teamB.score)
      : null;
  const ballsRemaining =
    match.currentInnings === 2
      ? Math.max(0, match.maxOvers * 6 - match.teamB.legalBalls)
      : null;

  return (
    <section
      aria-label="Match scoreboard"
      className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 text-white shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/90 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-400">
            <span className="uppercase tracking-wider text-blue-400">{match.format}</span>
            {match.seriesName && (
              <>
                <span aria-hidden="true">•</span>
                <span>{match.seriesName}</span>
              </>
            )}
            <span aria-hidden="true">•</span>
            <span className="tabular-nums">Cycle #{match.currentCycle}</span>
          </div>
          <h1 className="mt-1 text-lg font-bold tracking-tight text-white sm:text-xl">
            {match.title}
          </h1>
          {match.venue && (
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-400">
              <MapPin className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              {match.venue}
            </p>
          )}
        </div>
        <StatusBadge status={match.status} />
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {/* Batting Team */}
        <div className="rounded-lg border border-blue-500/30 bg-[#111A2E] p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-400">
                Batting • Innings {match.currentInnings}
              </span>
              <h2 className="mt-0.5 text-base font-semibold text-white">
                {battingTeam.name}{' '}
                <span className="text-xs font-normal text-slate-400">
                  ({battingTeam.shortName})
                </span>
              </h2>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-2xl font-bold text-white sm:text-3xl">
                {battingTeam.score}/{battingTeam.wickets}
              </p>
              <p className="text-xs text-slate-300">
                {battingTeam.overs} / {match.maxOvers} ov
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5 text-xs text-slate-300 tabular-nums">
            <span>
              CRR: <strong className="text-white">{battingTeam.runRate.toFixed(2)}</strong>
            </span>
            <span>
              Extras: <strong className="text-white">{battingTeam.extras.total}</strong>{' '}
              <span className="text-slate-400">
                (wd {battingTeam.extras.wides}, nb {battingTeam.extras.noBalls}, b{' '}
                {battingTeam.extras.byes}, lb {battingTeam.extras.legByes})
              </span>
            </span>
          </div>
        </div>

        {/* Bowling / Other Team */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Bowling
              </span>
              <h2 className="mt-0.5 text-base font-semibold text-slate-100">
                {bowlingTeam.name}{' '}
                <span className="text-xs font-normal text-slate-400">
                  ({bowlingTeam.shortName})
                </span>
              </h2>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-2xl font-bold text-slate-200 sm:text-3xl">
                {bowlingTeam.score}/{bowlingTeam.wickets}
              </p>
              <p className="text-xs text-slate-400">
                {bowlingTeam.overs} / {match.maxOvers} ov
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5 text-xs text-slate-400 tabular-nums">
            {match.resultSummary ? (
              <span className="font-medium text-emerald-300">{match.resultSummary}</span>
            ) : runsNeeded !== null && ballsRemaining !== null ? (
              <span className="font-medium text-blue-300">
                Target {match.targetRuns} • Need {runsNeeded} off {ballsRemaining} balls
              </span>
            ) : (
              <span>1st Innings in progress</span>
            )}
            <span>Total deliveries: {match.totalBalls}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
