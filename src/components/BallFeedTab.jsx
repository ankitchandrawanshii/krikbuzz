import React, { useState } from 'react';
import { Sparkles, ListOrdered, Radio, Trophy } from 'lucide-react';

function ballBadgeStyle(ball) {
  if (ball.isWicket) return 'bg-rose-500 text-white border-rose-400';
  if (ball.runsOffBat === 6) return 'bg-sky-500 text-slate-950 border-sky-300';
  if (ball.runsOffBat === 4) return 'bg-amber-400 text-slate-950 border-amber-200';
  if (ball.extraType === 'wide' || ball.extraType === 'noball')
    return 'bg-purple-500/20 text-purple-200 border-purple-400/50';
  if (ball.totalRuns === 0) return 'bg-slate-800 text-slate-400 border-slate-700';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30';
}

export default function BallFeedTab({ match, balls, summaries }) {
  const [view, setView] = useState('feed'); // 'feed' | 'scorecard'
  const [filter, setFilter] = useState('all'); // 'all' | 'wickets' | 'boundaries'

  const filteredBalls = [...balls]
    .sort((a, b) => b.seq - a.seq)
    .filter((b) => {
      if (filter === 'wickets') return b.isWicket;
      if (filter === 'boundaries') return b.runsOffBat === 4 || b.runsOffBat === 6;
      return true;
    });

  return (
    <div className="space-y-4">
      {/* AI Innings Summaries (G2) */}
      {summaries?.length > 0 && (
        <div className="space-y-2.5">
          {summaries.map((sum) => (
            <article
              key={`${sum.matchId}-${sum.innings}`}
              className="animate-slide-up rounded-2xl border border-amber-400/30 bg-gradient-to-br from-amber-500/10 via-slate-900/90 to-slate-950/95 p-4"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  <Trophy className="h-3.5 w-3.5" />
                  Innings {sum.innings} AI Summary
                </span>
                <span className="rounded-full bg-amber-400/15 px-2 py-0.5 font-mono-num text-[10px] font-semibold text-amber-200">
                  {sum.provider}
                </span>
              </div>
              <p className="text-sm font-semibold text-white">{sum.headline}</p>
              <ul className="mt-2 space-y-1 text-xs text-slate-300">
                {sum.highlights.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="font-mono-num font-bold text-amber-400">{i + 1}.</span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}

      {/* View toggle */}
      <div className="card-glass rounded-2xl p-3 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl bg-slate-900/90 p-1" role="tablist" aria-label="Match view">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'feed'}
              onClick={() => setView('feed')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === 'feed' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Ball-by-ball ({balls.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'scorecard'}
              onClick={() => setView('scorecard')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === 'scorecard' ? 'bg-amber-400/20 text-amber-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Full Scorecard
            </button>
          </div>

          {view === 'feed' && (
            <div className="flex items-center gap-1">
              {[
                ['all', 'All'],
                ['boundaries', '4s & 6s'],
                ['wickets', 'Wickets']
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    filter === id
                      ? 'bg-slate-100 text-slate-950'
                      : 'bg-slate-900/80 text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {view === 'feed' ? (
          <div className="scroll-thin max-h-[540px] space-y-2 overflow-y-auto pr-1" aria-live="polite">
            {filteredBalls.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
                {balls.length === 0
                  ? 'Waiting for the first delivery of the match…'
                  : 'No deliveries match this filter yet.'}
              </div>
            ) : (
              filteredBalls.map((ball) => (
                <div
                  key={`${ball.matchId}-${ball.seq}`}
                  className={`animate-slide-up flex items-start gap-3 rounded-xl border p-3 transition ${
                    ball.isWicket
                      ? 'border-rose-500/35 bg-rose-500/5'
                      : ball.runsOffBat === 6
                        ? 'border-sky-500/30 bg-sky-500/5'
                        : ball.runsOffBat === 4
                          ? 'border-amber-400/25 bg-amber-400/5'
                          : 'border-slate-800/80 bg-slate-950/50'
                  }`}
                >
                  <div className="flex shrink-0 flex-col items-center gap-1">
                    <span
                      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-1.5 font-mono-num text-xs font-extrabold ${ballBadgeStyle(ball)}`}
                    >
                      {ball.display}
                    </span>
                    <span className="font-mono-num text-[10px] text-slate-500">{ball.label}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-200">
                        {ball.bowler} <span className="font-normal text-slate-500">to</span> {ball.batter}
                      </p>
                      <span className="font-mono-num text-[10px] text-slate-500">
                        #{ball.seq} · Inn {ball.innings}
                      </span>
                    </div>
                    {ball.commentary ? (
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">{ball.commentary}</p>
                    ) : (
                      <p className="mt-1 inline-flex items-center gap-1.5 text-xs italic text-slate-500">
                        <Sparkles className="h-3 w-3 animate-pulse text-sky-400" />
                        Generating AI commentary…
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {match?.innings
              ?.filter((inn) => inn.totalDeliveries > 0)
              .map((inn) => (
                <div key={inn.innings} className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl bg-slate-900/90 px-3.5 py-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      {inn.battingTeam} Innings {inn.innings}
                    </span>
                    <span className="font-mono-num text-sm font-bold text-white">
                      {inn.runs}/{inn.wickets} ({inn.overs} ov · RR {Number(inn.runRate).toFixed(2)})
                    </span>
                  </div>

                  {/* Batting table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-2 pr-2 font-medium">Batter</th>
                          <th className="px-2 py-2 text-right font-medium">R</th>
                          <th className="px-2 py-2 text-right font-medium">B</th>
                          <th className="px-2 py-2 text-right font-medium">4s</th>
                          <th className="px-2 py-2 text-right font-medium">6s</th>
                          <th className="py-2 pl-2 text-right font-medium">SR</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {inn.batters.map((b) => (
                          <tr key={b.name} className="hover:bg-slate-900/40">
                            <td className="py-2 pr-2">
                              <div className="font-semibold text-slate-100">
                                {b.name}
                                {!b.isOut && <span className="ml-1 text-emerald-400">*</span>}
                              </div>
                              <div className="text-[11px] text-slate-500">{b.dismissal}</div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono-num font-bold text-white">{b.runs}</td>
                            <td className="px-2 py-2 text-right font-mono-num text-slate-400">{b.balls}</td>
                            <td className="px-2 py-2 text-right font-mono-num text-slate-400">{b.fours}</td>
                            <td className="px-2 py-2 text-right font-mono-num text-slate-400">{b.sixes}</td>
                            <td className="py-2 pl-2 text-right font-mono-num text-slate-300">{b.strikeRate}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Extras */}
                  <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-400">
                    <span>Extras</span>
                    <span className="font-mono-num text-slate-200">
                      {inn.extras.total} (wd {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
                    </span>
                  </div>

                  {/* Bowling table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-2 pr-2 font-medium">Bowler</th>
                          <th className="px-2 py-2 text-right font-medium">O</th>
                          <th className="px-2 py-2 text-right font-medium">R</th>
                          <th className="px-2 py-2 text-right font-medium">W</th>
                          <th className="py-2 pl-2 text-right font-medium">Econ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {inn.bowlers.map((bw) => (
                          <tr key={bw.name} className="hover:bg-slate-900/40">
                            <td className="py-2 pr-2 font-semibold text-slate-200">{bw.name}</td>
                            <td className="px-2 py-2 text-right font-mono-num text-slate-400">{bw.overs}</td>
                            <td className="px-2 py-2 text-right font-mono-num text-slate-300">{bw.runs}</td>
                            <td className="px-2 py-2 text-right font-mono-num font-bold text-rose-300">{bw.wickets}</td>
                            <td className="py-2 pl-2 text-right font-mono-num text-slate-400">{bw.economy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Fall of wickets */}
                  {inn.fallOfWickets.length > 0 && (
                    <div className="text-[11px] leading-relaxed text-slate-400">
                      <span className="font-semibold text-slate-300">Fall of wickets: </span>
                      {inn.fallOfWickets
                        .map((f) => `${f.score} (${f.batter}, ${f.over} ov)`)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
