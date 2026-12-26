import { Award, MessageSquare, Radio, Sparkles, Target } from 'lucide-react';
import { NavLink } from 'react-router-dom';

export function MatchSubNav({ matchId }: { matchId: string }) {
  const tabs = [
    { label: 'Live Centre', to: `/matches/${matchId}`, icon: Radio, end: true },
    { label: 'Predictions', to: `/matches/${matchId}/predictions`, icon: Target },
    { label: 'Leaderboard', to: `/matches/${matchId}/leaderboard`, icon: Award },
    { label: 'Fan Chat', to: `/matches/${matchId}/chat`, icon: MessageSquare },
    { label: 'Ask the Match', to: `/matches/${matchId}/ask`, icon: Sparkles },
  ];

  return (
    <nav
      aria-label="Match centre sections"
      className="flex gap-1.5 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.label}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:text-sm ${
                isActive
                  ? 'bg-[#0B1220] text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`
            }
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {tab.label}
          </NavLink>
        );
      })}
    </nav>
  );
}
