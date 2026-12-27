import React, { useCallback, useEffect, useState } from 'react';
import { Globe, RefreshCw, MapPin, KeyRound, Loader2, ExternalLink, AlertCircle } from 'lucide-react';
import { api } from '../lib/api.js';

export default function LiveMatchesPanel({ isAdmin }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingId, setRefreshingId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState(null); // auto-picks 'live' when live matches exist

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await api.getLiveMatches();
      setData(res);
      setFilter((cur) => (cur !== null ? cur : res.liveCount > 0 ? 'live' : 'all'));
    } catch (err) {
      setError(err.message || 'Could not load real live matches.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000); // reads server cache; costs 0 extra API quota!
    return () => clearInterval(timer);
  }, [load]);

  async function handleAdminRefresh() {
    setRefreshing(true);
    setNotice('');
    setError('');
    try {
      const res = await api.refreshLiveMatches();
      setData(res);
      if (res.cooldownSec > 0) {
        setNotice(`Quota shield active — try manual refresh again in ${res.cooldownSec}s.`);
      } else {
        setNotice(`Synced from CricketData (${new Date(res.cachedAt).toLocaleTimeString()}). Note: free-tier scores can lag 1–3 min behind TV.`);
      }
    } catch (err) {
      setError(err.message || 'Refresh failed.');
    } finally {
      setRefreshing(false);
    }
  }

  async function handleMatchRefresh(matchId) {
    setRefreshingId(matchId);
    setNotice('');
    setError('');
    try {
      const res = await api.getLiveMatchInfo(matchId, isAdmin);
      if (res.match) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                quota: res.quota || prev.quota,
                cachedAt: res.cachedAt || prev.cachedAt,
                matches: prev.matches.map((m) =>
                  m.id === res.match.id ? { ...m, ...res.match, series: m.series } : m
                )
              }
            : prev
        );
        setNotice(`Direct score synced for ${res.match.name} (${new Date(res.cachedAt).toLocaleTimeString()}).`);
      }
    } catch (err) {
      setError(err.message || 'Could not fetch latest match info.');
    } finally {
      setRefreshingId(null);
    }
  }

  const activeFilter = filter ?? 'all';
  const matches = (data?.matches || []).filter((m) => {
    if (activeFilter === 'live') return m.isLive;
    if (activeFilter === 'india') return m.isIndia;
    return true;
  });

  if (loading) {
    return (
      <div className="card-glass flex items-center justify-center gap-2 rounded-2xl p-8 text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
        Checking real-world live matches…
      </div>
    );
  }

  return (
    <section className="card-glass rounded-2xl p-4 sm:p-5" aria-label="Real live cricket scores">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 font-display text-base font-bold text-white">
            <Globe className="h-4 w-4 text-emerald-400" />
            Real Live Matches
          </h2>
          <p className="text-[11px] text-slate-400">
            Free-tier CricketData.org feed · cached server-side for all fans
          </p>
        </div>

        <div className="flex items-center gap-2">
          {data?.quota && (
            <span
              className="rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 font-mono-num text-[10px] text-slate-300"
              title="Free daily API quota used by the server"
            >
              Quota {data.quota.hitsToday}/{data.quota.hitsLimit}
            </span>
          )}
          {isAdmin && data?.configured && (
            <button
              type="button"
              disabled={refreshing}
              onClick={handleAdminRefresh}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:border-emerald-400/50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-emerald-400 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-3 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="mb-3 text-[11px] text-emerald-300">
          {notice}
        </p>
      )}
      {data?.warning && (
        <p className="mb-3 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          API note: {data.warning}
        </p>
      )}

      {!data?.configured ? (
        <div className="rounded-2xl border border-dashed border-amber-400/35 bg-amber-500/5 p-5">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
              <KeyRound className="h-4 w-4" />
            </span>
            <div className="space-y-2 text-xs text-slate-300">
              <p className="font-display text-sm font-bold text-white">
                Connect your free live-score API key (2 minutes)
              </p>
              <ol className="list-decimal space-y-1 pl-4 text-slate-300">
                <li>
                  Create a free lifetime account at{' '}
                  <a
                    href="https://cricketdata.org/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 font-semibold text-amber-300 underline hover:text-amber-200"
                  >
                    cricketdata.org
                    <ExternalLink className="h-3 w-3" />
                  </a>{' '}
                  and copy your API key (100 hits/day free).
                </li>
                <li>
                  Paste it into <code className="rounded bg-slate-900 px-1.5 py-0.5 font-mono-num text-amber-200">backend/.env</code>:
                  <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-950/90 p-2 font-mono-num text-[11px] text-emerald-300">
                    CRICKET_API_KEY=your_free_key_here
                  </pre>
                </li>
                <li>Restart the backend — real live matches (including India games!) appear here automatically.</li>
              </ol>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {[
                ['all', `All (${data.matches.length})`],
                ['live', `Live (${data.liveCount})`],
                ['india', 'India']
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    activeFilter === id
                      ? 'bg-slate-100 text-slate-950'
                      : 'bg-slate-900/80 text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {data.cachedAt && (
              <span className="font-mono-num text-[10px] text-slate-500">
                Updated {new Date(data.cachedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
          </div>

          {matches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
              No matches match this filter right now.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {matches.map((m) => (
                <article
                  key={m.id}
                  className={`rounded-xl border p-3.5 transition ${
                    m.isIndia
                      ? 'border-amber-400/40 bg-amber-500/5'
                      : m.isLive
                        ? 'border-emerald-400/35 bg-emerald-500/5'
                        : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="rounded bg-slate-900 px-2 py-0.5 font-mono-num text-[10px] font-bold text-slate-300">
                      {m.matchType}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        m.isLive
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : m.state === 'upcoming'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {m.isLive && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
                      {m.state}
                    </span>
                  </div>

                  <h3 className="text-xs font-bold text-white">{m.name}</h3>

                  <div className="mt-2.5 space-y-1.5">
                    {m.scores.length > 0 ? (
                      m.scores.map((sc, i) => (
                        <div key={i} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-slate-300">{sc.inning}</span>
                          <span className="shrink-0 font-mono-num font-bold text-white">
                            {sc.runs !== null && sc.runs !== undefined ? (
                              <>
                                {sc.runs}/{sc.wickets}{' '}
                                {sc.overs !== '' && sc.overs !== undefined && (
                                  <span className="font-normal text-slate-400">({sc.overs})</span>
                                )}
                              </>
                            ) : (
                              sc.rawScore
                            )}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span>{m.teams[0]?.shortName} vs {m.teams[1]?.shortName}</span>
                        <span>No score yet</span>
                      </div>
                    )}
                  </div>

                  <p className="mt-2.5 text-[11px] font-medium text-amber-200">{m.status}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    {m.venue ? (
                      <p className="flex min-w-0 items-center gap-1 truncate text-[10px] text-slate-500">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{m.venue}</span>
                      </p>
                    ) : (
                      <span />
                    )}
                    {m.isLive && (
                      <button
                        type="button"
                        disabled={refreshingId === m.id}
                        onClick={() => handleMatchRefresh(m.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-2.5 w-2.5 ${refreshingId === m.id ? 'animate-spin' : ''}`} />
                        Sync score
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
