import { config } from '../config/env.js';

const MIN_MANUAL_REFRESH_COOLDOWN_MS = 60_000; // Protect free-tier 100 hits/day quota

export function normalizeExternalMatch(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const teams = Array.isArray(raw.teams) ? raw.teams : [];
  const teamInfo = Array.isArray(raw.teamInfo) ? raw.teamInfo : [];

  const getTeam = (idx) => {
    const name = teams[idx] || teamInfo[idx]?.name || `Team ${idx + 1}`;
    const info =
      teamInfo.find((t) => t?.name?.toLowerCase() === name.toLowerCase()) ||
      teamInfo[idx] ||
      {};
    return {
      name,
      shortName: info.shortname || name.slice(0, 3).toUpperCase(),
      img: info.img || null
    };
  };

  const scores = Array.isArray(raw.score)
    ? raw.score.map((s) => ({
        inning: String(s?.inning || ''),
        runs: Number(s?.r ?? 0),
        wickets: Number(s?.w ?? 0),
        overs: s?.o ?? 0
      }))
    : [];

  const started = Boolean(raw.matchStarted);
  const ended = Boolean(raw.matchEnded);
  const state = ended ? 'completed' : started ? 'live' : 'upcoming';
  const isIndia = teams.some((t) => /\bindia\b/i.test(String(t)));

  return {
    id: String(raw.id || ''),
    name: String(raw.name || teams.join(' vs ') || 'Cricket Match'),
    matchType: String(raw.matchType || 'match').toUpperCase(),
    status: String(raw.status || (state === 'upcoming' ? 'Scheduled' : state)),
    venue: String(raw.venue || ''),
    date: raw.date || null,
    dateTimeGMT: raw.dateTimeGMT || null,
    state,
    isLive: state === 'live',
    isIndia,
    teams: [getTeam(0), getTeam(1)],
    scores
  };
}

export function sortLiveMatches(matches) {
  const rank = { live: 0, upcoming: 1, completed: 2 };
  return [...matches].sort((a, b) => {
    if (rank[a.state] !== rank[b.state]) return rank[a.state] - rank[b.state];
    if (a.isIndia !== b.isIndia) return a.isIndia ? -1 : 1;
    const da = a.dateTimeGMT ? Date.parse(a.dateTimeGMT) : 0;
    const db = b.dateTimeGMT ? Date.parse(b.dateTimeGMT) : 0;
    return db - da;
  });
}

/**
 * Free-tier CricketData.org (CricAPI) adapter with single server-side cache
 * so 100 hits/day serves unlimited connected fans cleanly!
 */
export function createLiveMatchesService({
  apiKey = config.cricketApi.apiKey,
  baseUrl = config.cricketApi.baseUrl,
  cacheTtlMs = config.cricketApi.cacheTtlMs,
  timeoutMs = config.cricketApi.timeoutMs,
  fetchFn = fetch
} = {}) {
  let cache = {
    matches: [],
    quota: null,
    cachedAt: 0,
    error: null
  };
  let inflight = null;

  function isConfigured() {
    return Boolean(apiKey && apiKey.trim());
  }

  function buildResponse(fromCache) {
    const liveCount = cache.matches.filter((m) => m.isLive).length;
    return {
      configured: isConfigured(),
      provider: 'cricketdata.org',
      matches: cache.matches,
      liveCount,
      quota: cache.quota,
      cached: fromCache,
      cacheTtlMs,
      cachedAt: cache.cachedAt ? new Date(cache.cachedAt).toISOString() : null,
      nextRefreshAt: cache.cachedAt ? new Date(cache.cachedAt + cacheTtlMs).toISOString() : null,
      warning: cache.error || null
    };
  }

  async function fetchFromProvider() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `${baseUrl}/currentMatches?apikey=${encodeURIComponent(apiKey.trim())}&offset=0`;
      const res = await fetchFn(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`CricketData API returned HTTP ${res.status}`);
      }
      const payload = await res.json();
      if (payload?.status !== 'success') {
        throw new Error(payload?.reason || payload?.message || 'CricketData API returned an error status');
      }
      const list = Array.isArray(payload.data)
        ? sortLiveMatches(payload.data.map(normalizeExternalMatch).filter(Boolean))
        : [];
      const info = payload.info || {};
      cache = {
        matches: list,
        quota: {
          hitsToday: Number(info.hitsToday ?? 0),
          hitsLimit: Number(info.hitsLimit ?? 100)
        },
        cachedAt: Date.now(),
        error: null
      };
      return buildResponse(false);
    } catch (err) {
      cache = {
        ...cache,
        error: err.message || 'Could not reach CricketData API'
      };
      return buildResponse(true);
    } finally {
      clearTimeout(timer);
    }
  }

  async function getLiveMatches({ forceRefresh = false } = {}) {
    if (!isConfigured()) {
      return {
        configured: false,
        provider: 'cricketdata.org',
        matches: [],
        liveCount: 0,
        quota: null,
        cached: false,
        cacheTtlMs,
        cachedAt: null,
        nextRefreshAt: null,
        setupInstructions:
          'Add your free CRICKET_API_KEY from https://cricketdata.org to backend/.env and restart the backend.'
      };
    }

    const age = Date.now() - cache.cachedAt;
    const freshEnough = cache.cachedAt > 0 && age < cacheTtlMs;
    const cooldownActive = cache.cachedAt > 0 && age < MIN_MANUAL_REFRESH_COOLDOWN_MS;

    if ((!forceRefresh && freshEnough) || (forceRefresh && cooldownActive)) {
      return {
        ...buildResponse(true),
        cooldownSec:
          forceRefresh && cooldownActive
            ? Math.ceil((MIN_MANUAL_REFRESH_COOLDOWN_MS - age) / 1000)
            : 0
      };
    }

    if (!inflight) {
      inflight = fetchFromProvider().finally(() => {
        inflight = null;
      });
    }
    return inflight;
  }

  return { isConfigured, getLiveMatches };
}
