import type { SerializedBall } from '../types/api';
import { formatBallChipLabel } from '../utils/cricketStats';

export function BallChip({ ball }: { ball: SerializedBall }) {
  const label = formatBallChipLabel(ball);

  let style = 'border-slate-200 bg-slate-100 text-slate-800';
  if (ball.isWicket && ball.wicketType !== 'RETIRED_HURT') {
    style = 'border-rose-600 bg-rose-600 text-white';
  } else if (ball.isSix || ball.runsScored === 6) {
    style = 'border-emerald-600 bg-emerald-600 text-white';
  } else if (ball.isBoundary || ball.runsScored === 4) {
    style = 'border-blue-600 bg-blue-600 text-white';
  } else if (ball.extraType !== 'NONE') {
    style = 'border-amber-300 bg-amber-50 text-amber-900';
  } else if (ball.runsScored === 0) {
    style = 'border-slate-200 bg-white text-slate-500';
  }

  return (
    <span
      title={`Over ${ball.overLabel} — ${label}`}
      aria-label={`Delivery ${ball.overLabel}: ${label}`}
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-1.5 text-xs font-semibold tabular-nums ${style}`}
    >
      {label}
    </span>
  );
}
