import React from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import type {
  CareerProfile,
  LeaderboardEntry,
} from '../network/statsApi';

export interface CareerPanelProps {
  callsign: string;
  profile: CareerProfile | null;
  leaderboard: LeaderboardEntry[];
  localKills: number;
  localDeaths?: number;
  localWins: number;
  localMatches: number;
  loading: boolean;
  fallbackMode: boolean;
  notice?: string;
  onRefresh: () => void;
  currentPlayerId?: string | null;
}

function formatRatio(kills: number, deaths: number): string {
  if (deaths <= 0) return kills > 0 ? kills.toFixed(2) : '0.00';
  return (kills / deaths).toFixed(2);
}

export const CareerPanel: React.FC<CareerPanelProps> = ({
  callsign,
  profile,
  leaderboard,
  localKills,
  localDeaths,
  localWins,
  localMatches,
  loading,
  fallbackMode,
  notice,
  onRefresh,
  currentPlayerId,
}) => {
  const stats = profile?.stats;
  const synced = !fallbackMode && Boolean(profile);
  const careerRows = [
    { label: 'KILLS', value: stats ? String(stats.kills) : String(localKills) },
    {
      label: 'DEATHS',
      value: stats ? String(stats.deaths) : (localDeaths === undefined ? '—' : String(localDeaths)),
    },
    {
      label: 'K/D RATIO',
      value: stats ? formatRatio(stats.kills, stats.deaths) : '—',
    },
    { label: 'WINS', value: stats ? String(stats.wins) : String(localWins) },
    {
      label: 'MATCHES',
      value: stats ? String(stats.matchesPlayed) : String(localMatches),
    },
    {
      label: 'BOMB PLANTS',
      value: stats ? String(stats.bombPlants) : '—',
    },
    {
      label: 'BOMB DEFUSES',
      value: stats ? String(stats.bombDefuses) : '—',
    },
  ];

  return (
    <div className="flex min-h-0 w-full flex-1 items-start justify-center">
      <div className="flex max-h-full w-full max-w-5xl flex-col overflow-y-auto border border-white/12 bg-[#0b1017]/95 p-3 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="min-w-0">
            <div className="font-mono-tabular text-[9px] font-semibold tracking-widest text-slate-400">
              OPERATOR CAREER
            </div>
            <h2 className="mt-0.5 truncate font-display text-lg font-bold text-white sm:text-xl">
              {profile?.callsign ?? callsign}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`border px-2 py-1 font-mono-tabular text-[9px] font-bold tracking-wider ${
                synced
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
              }`}
            >
              {synced ? 'SYNCED' : 'LOCAL FALLBACK'}
            </span>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 border border-white/15 bg-white/[0.04] px-2 py-1.5 font-mono-tabular text-[9px] font-bold tracking-wider text-slate-200 transition-colors hover:border-amber-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-wait disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              REFRESH
            </button>
          </div>
        </div>

        {notice && (
          <div className="mt-3 border border-amber-400/25 bg-amber-400/[0.08] px-3 py-2 font-mono-tabular text-[10px] leading-relaxed text-amber-200">
            {notice}
          </div>
        )}

        <section className="mt-3" aria-label="Career statistics">
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {careerRows.map((row) => (
              <div
                key={row.label}
                className="min-w-0 border border-white/10 bg-[#0e131b] px-2.5 py-2"
              >
                <div className="truncate font-mono-tabular text-[9px] font-semibold tracking-widest text-slate-400">
                  {row.label}
                </div>
                <div className="mt-1 font-display text-lg font-bold text-white">
                  {row.value}
                </div>
              </div>
            ))}
          </div>
        </section>

        <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
          <section
            className="min-w-0 border border-white/10 bg-[#0e131b] p-3"
            aria-label="Recent online matches"
          >
            <h3 className="font-display text-sm font-bold text-white">Recent Online Matches</h3>
            {profile?.recentMatches?.length ? (
              <div className="mt-2 space-y-1.5">
                {profile.recentMatches.slice(0, 10).map((match) => (
                  <div
                    key={match.matchId}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 border border-white/[0.08] bg-black/30 px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono-tabular text-[10px] font-bold tracking-wider text-slate-200">
                        {match.mode.toUpperCase()} · {match.mapId.toUpperCase()}
                      </div>
                      <div className="mt-1 truncate text-[12px] text-slate-400">
                        {new Date(match.playedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-block border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${
                          match.won
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-red-400/40 bg-red-500/15 text-red-300'
                        }`}
                      >
                        {match.won ? 'WIN' : 'LOSS'}
                      </span>
                      <div className="mt-1 font-mono-tabular text-[9px] text-slate-300">
                        {match.kills}/{match.deaths} · P{match.bombPlants} D{match.bombDefuses}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-2 border border-white/[0.08] bg-black/30 px-3 py-5 text-center text-[12px] text-slate-400">
                No online matches played yet.
              </div>
            )}
          </section>

          <section
            className="min-w-0 border border-white/10 bg-[#0e131b] p-3"
            aria-label="Global leaderboard"
          >
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <h3 className="font-display text-sm font-bold text-white">Global Leaderboard</h3>
            </div>
            {leaderboard.length ? (
              <div className="mt-2 min-w-0">
                <div className="grid grid-cols-[28px_minmax(0,1fr)_36px_36px_44px] gap-1 border-b border-white/10 pb-1.5 font-mono-tabular text-[9px] font-bold tracking-wider text-slate-400">
                  <span>#</span>
                  <span>CALLSIGN</span>
                  <span className="text-right">W</span>
                  <span className="text-right">K</span>
                  <span className="text-right">K/D</span>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {leaderboard.slice(0, 25).map((entry, index) => {
                    const isCurrent = currentPlayerId === entry.playerId;
                    return (
                      <div
                        key={entry.playerId}
                        className={`grid min-w-0 grid-cols-[28px_minmax(0,1fr)_36px_36px_44px] gap-1 py-2 font-mono-tabular text-[10px] ${
                          isCurrent
                            ? 'border-l-2 border-l-amber-400 bg-amber-400/[0.10] pl-1.5 text-amber-200'
                            : 'text-slate-300'
                        }`}
                      >
                        <span>{index + 1}</span>
                        <span className="min-w-0 truncate">{entry.callsign}</span>
                        <span className="text-right">{entry.wins}</span>
                        <span className="text-right">{entry.kills}</span>
                        <span className="text-right">{formatRatio(entry.kills, entry.deaths)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="mt-2 border border-white/[0.08] bg-black/30 px-3 py-5 text-center text-[12px] text-slate-400">
                Leaderboard unavailable.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
