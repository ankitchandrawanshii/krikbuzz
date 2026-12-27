import React from 'react';
import { Wifi, WifiOff, RefreshCw, MapPin, Zap } from 'lucide-react';

function chipClass(ball) {
  if (ball.isWicket) return 'bg-rose-500 text-white border-rose-400 shadow-rose-500/30';
  if (ball.totalRuns >= 6 || (ball.display && ball.display.includes('6')))
    return 'bg-sky-500 text-slate-950 border-sky-300 shadow-sky-500/30';
  if (ball.totalRuns === 4 || (ball.display && ball.display === '4'))
    return 'bg-amber-400 text-slate-950 border-amber-200 shadow-amber-400/30';
  if (ball.extraType === 'wide' || ball.extraType === 'noball')
    return 'bg-purple-500/25 text-purple-200 border-purple-400/50';
  if (ball.totalRuns === 0)
    return 'bg-slate-800/90 text-slate-400 border-slate-700';
  return 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40';
}

export default function ScoreboardHeader({
  match,
  matches,
  selectedMatchId,
  onSelectMatch,
  wsStatus,
  wicketFlash,
  isOfflineCache
}) {
  const sb = match?.scoreboard;
  const inn1 = match?.innings?.[0];
  const inn2 = match?.innings?.[1];
  const currentOverBalls = match?.currentOver?.balls || [];

  const statusMeta = (() => {
    if (wsStatus.state === 'offline' || isOfflineCache) {
      return { label: 'Offline cache', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300', icon: WifiOff };
    }
    if (wsStatus.state === 'replaying') {
      return {
        label: `Catching up${wsStatus.catchupCount ? ` (${wsStatus.catchupCount})` : ''}`,
        cls: 'border-sky-400/40 bg-sky-500/15 text-sky-300',
        icon: RefreshCw
      };
    }
    if (wsStatus.state === 'reconnecting' || wsStatus.state === 'connecting') {
      return { label: 'Reconnecting…', cls: 'border-amber-400/40 bg-amber-500/15 text-amber-300', icon: RefreshCw };
    }
    if (match?.status === 'completed') {
      return { label: 'Final', cls: 'border-slate-500/40 bg-slate-700/40 text-slate-200', icon: Wifi };
    }
    return { label: 'LIVE', cls: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300', icon: Wifi };
  })();
  const StatusIcon = statusMeta.icon;

  return (
    <section
      aria-label="Live scoreboard"
      className={`card-glass relative overflow-hidden rounded-2xl p-4 sm:p-5 ${
        wicketFlash ? 'animate-wicket-flash border-rose-500/70' : ''
      }`}
    >
      {/* Top strip: match switcher + connection state */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {matches.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectMatch(m.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                selectedMatchId === m.id
                  ? 'bg-slate-100 text-slate-950 shadow'
                  : 'bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-100'
              }`}
            >
              {m.status === 'live' && (
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
              )}
              {m.teamA.code} vs {m.teamB.code}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span
            className="hidden items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900/80 px-2.5 py-0.5 font-mono-num text-[11px] text-slate-400 sm:inline-flex"
            title="Latest synchronized ball sequence number"
          >
            <Zap className="h-3 w-3 text-amber-400" />
            seq #{match?.lastSeq ?? 0}
          </span>
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${statusMeta.cls}`}
          >
            {wsStatus.state === 'live' && match?.status !== 'completed' ? (
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
            ) : (
              <StatusIcon className={`h-3 w-3 ${wsStatus.state === 'replaying' || wsStatus.state === 'reconnecting' ? 'animate-spin' : ''}`} />
            )}
            {statusMeta.label}
          </span>
        </div>
      </div>

      {/* Venue & format */}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
        <span className="font-semibold text-slate-200">{match?.title}</span>
        <span className="inline-flex items-center gap-1 text-slate-400">
          <MapPin className="h-3 w-3 text-slate-500" />
          {match?.venue}
        </span>
      </div>

      {/* Main score display */}
      {sb && (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-baseline gap-3">
              <span className="text-sm font-bold uppercase tracking-wider text-amber-400">
                {sb.battingTeam}
              </span>
              <span
                className="font-display tabular-nums text-4xl font-bold tracking-tight text-white sm:text-5xl"
                aria-live="polite"
              >
                {sb.runs}/{sb.wickets}
              </span>
              <span className="font-mono-num text-base font-medium text-slate-400 sm:text-lg">
                ({sb.overs}/{sb.totalOvers} ov)
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="font-mono-num text-slate-300">
                CRR <strong className="text-white">{Number(sb.runRate).toFixed(2)}</strong>
              </span>
              {sb.requiredRunRate !== null && (
                <span className="font-mono-num text-amber-300">
                  RRR <strong>{Number(sb.requiredRunRate).toFixed(2)}</strong>
                </span>
              )}
              {sb.target !== null && (
                <span className="font-mono-num text-sky-300">
                  Target <strong>{sb.target}</strong>
                </span>
              )}
              <span className="text-slate-400">
                Extras <strong className="font-mono-num text-slate-200">{sb.extras}</strong>
              </span>
            </div>
          </div>

          {/* Compact innings pills */}
          <div className="flex gap-2 sm:flex-col sm:items-end">
            {inn1 && (
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs">
                <span className="text-slate-400">{match.teamA.code}: </span>
                <span className="font-mono-num font-bold text-slate-100">
                  {inn1.runs}/{inn1.wickets}
                </span>
                <span className="font-mono-num text-slate-500"> ({inn1.overs})</span>
              </div>
            )}
            {inn2 && (inn2.totalDeliveries > 0 || sb.innings === 2) && (
              <div className="rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-1.5 text-xs">
                <span className="text-amber-300">{match.teamB.code}: </span>
                <span className="font-mono-num font-bold text-white">
                  {inn2.runs}/{inn2.wickets}
                </span>
                <span className="font-mono-num text-slate-400"> ({inn2.overs})</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Result / chase equation bar */}
      {match?.resultText && (
        <div className="mt-3 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs font-medium text-amber-200 sm:text-sm">
          {match.resultText}
        </div>
      )}

      {/* Active crease strip + current over balls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
          {match?.lastBall && (
            <>
              <span>
                <span className="text-slate-500">BAT </span>
                <strong className="text-white">{match.lastBall.batter}</strong>
              </span>
              <span>
                <span className="text-slate-500">BOWL </span>
                <strong className="text-white">{match.lastBall.bowler}</strong>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5" aria-label={`Current over ${match?.currentOver?.over || 1} deliveries`}>
          <span className="mr-1 font-mono-num text-[11px] font-semibold uppercase text-slate-500">
            Ov {match?.currentOver?.over || 1}
          </span>
          {currentOverBalls.length === 0 ? (
            <span className="text-xs text-slate-500">Waiting for first ball…</span>
          ) : (
            currentOverBalls.map((b) => (
              <span
                key={b.seq}
                className={`animate-ball-pop inline-flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 font-mono-num text-[11px] font-bold shadow-sm ${chipClass(b)}`}
              >
                {b.display}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
