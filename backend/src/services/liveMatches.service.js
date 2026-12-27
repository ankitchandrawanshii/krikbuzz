import { config } from '../config/env.js';

const MIN_MANUAL_REFRESH_COOLDOWN_MS = 20_000; // Protect free-tier 100 hits/day quota
const MATCH_INFO_CACHE_MS = 20_000; // Short cache for direct single-match live refresh

function parseTeamLabel(rawLabel) {
  const str = String(rawLabel || '').trim();
  const bracketMatch = str.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
  if (bracketMatch) {
    return {
      name: bracketMatch[1].trim(),
      shortName: bracketMatch[2].trim().toUpperCase()
    };
  }
  return {
    name: str || 'TBD',
    shortName: (str || 'TBD').slice(0, 3).toUpperCase()
  };
}

function parseScoreString(teamLabel, scoreStr) {
  const raw = String(scoreStr || '').trim();
  if (!raw || /^yet to bat$/i.test(raw)) return null;
  const parsed = raw.match(/^(\d+)\s*\/\s*(\d+)(?:\s*\(([^)]+)\))?$/);
  if (parsed) {
    return {
      inning: teamLabel,
      runs: Number(parsed[1]),
      wickets: Number(parsed[2]),
      overs: parsed[3] ? parsed[3].replace(/\s*ov(ers?)?$/i, '').trim() : '',
      rawScore: raw
    };
  }
  return {
    inning: teamLabel,
    runs: null,
    wickets: null,
    overs: '',
    rawScore: raw
  };
}

export function normalizeCricScoreMatch(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const t1 = parseTeamLabel(raw.t1);
  const t2 = parseTeamLabel(raw.t2);
  const ms = String(raw.ms || '').toLowerCase();
  const statusStr = String(raw.status || '');

  let state = 'upcoming';
  if (ms === 'live') state = 'live';
  else if (ms === 'result' || ms === 'completed' || /\b(won by|match tied|no result|abandoned)\b/i.test(statusStr)) {
    state = 'completed';
  } else if (ms === 'fixture') {
    state = 'upcoming';
  } else if (raw.t1s || raw.t2s) {
    state = 'live';
  }

  const scores = [parseScoreString(t1.name, raw.t1s), parseScoreString(t2.name, raw.t2s)].filter(Boolean);
  const isIndia = /\bindia\b/i.test(`${t1.name} ${t2.name} ${raw.series || ''} ${raw.name || ''}`);

  return {
    id: String(raw.id || ''),
    name: String(raw.name || `${t1.name} vs ${t2.name}`),
    series: String(raw.series || ''),
    matchType: String(raw.matchType || 'match').toUpperCase(),
    status: statusStr || (state === 'upcoming' ? 'Scheduled' : state),
    venue: String(raw.venue || ''),
    date: raw.dateTimeGMT ? String(raw.dateTimeGMT).slice(0, 10) : null,
    dateTimeGMT: raw.dateTimeGMT || null,
    state,
    isLive: state === 'live',
    isIndia,
    teams: [
      { ...t1, img: raw.t1img || null },
      { ...t2, img: raw.t2img || null }
    ],
    scores
  };
}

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
        overs: s?.o ?? 0,
        rawScore: `${s?.r ?? 0}/${s?.w ?? 0} (${s?.o ?? 0})`
      }))
    : [];

  const started = Boolean(raw.matchStarted);
  const ended = Boolean(raw.matchEnded);
  const statusStr = String(raw.status || '');
  const state = ended ? 'completed' : started ? 'live' : 'upcoming';
  const isIndia = /\bindia\b/i.test(`${teams.join(' ')} ${raw.name || ''}`);

  return {
    id: String(raw.id || ''),
    name: String(raw.name || teams.join(' vs ') || 'Cricket Match'),
    series: '',
    matchType: String(raw.matchType || 'match').toUpperCase(),
    status: statusStr || (state === 'upcoming' ? 'Scheduled' : state),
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
 * Free-tier CricketData.org (CricAPI) adapter with single server-side cache.
 * Uses `/v1/cricScore` FIRST (1 API call, unpaginated rolling 15-day window covering
 * ALL live matches including India games), and falls back to paginated `/v1/currentMatches`
 * if needed.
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
    endpointUsed: null,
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
      endpointUsed: cache.endpointUsed,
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

  async function requestJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`CricketData API returned HTTP ${res.status}`);
      const payload = await res.json();
      if (payload?.status !== 'success') {
        throw new Error(payload?.reason || payload?.message || 'CricketData API returned an error status');
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchCurrentMatchesPaginated(key) {
    const collected = [];
    let lastInfo = {};
    const maxPages = 3; // Guard quota: max 3 pages (75 matches)
    for (let page = 0; page < maxPages; page++) {
      const offset = page * 25;
      const url = `${baseUrl}/currentMatches?apikey=${encodeURIComponent(key)}&offset=${offset}`;
      const payload = await requestJson(url);
      lastInfo = payload.info || {};
      const rows = Array.isArray(payload.data) ? payload.data : [];
      collected.push(...rows.map(normalizeExternalMatch).filter(Boolean));
      const totalRows = Number(lastInfo.totalRows || rows.length);
      if (rows.length < 25 || offset + rows.length >= totalRows) break;
    }
    return { matches: sortLiveMatches(collected), info: lastInfo };
  }

  async function fetchFromProvider() {
    const key = apiKey.trim();
    try {
      // 1. Primary: /v1/cricScore — single hit, no 25-row pagination cutoff!
      let matches = [];
      let info = {};
      let endpointUsed = 'cricScore';

      try {
        const cricPayload = await requestJson(`${baseUrl}/cricScore?apikey=${encodeURIComponent(key)}`);
        info = cricPayload.info || {};
        const rows = Array.isArray(cricPayload.data) ? cricPayload.data : [];
        matches = sortLiveMatches(rows.map(normalizeCricScoreMatch).filter(Boolean));
      } catch {
        // Fallback to paginated currentMatches if cricScore is unavailable
        const cm = await fetchCurrentMatchesPaginated(key);
        matches = cm.matches;
        info = cm.info;
        endpointUsed = 'currentMatches';
      }

      // If cricScore returned zero live matches, check paginated currentMatches once
      if (endpointUsed === 'cricScore' && !matches.some((m) => m.isLive)) {
        try {
          const cm = await fetchCurrentMatchesPaginated(key);
          if (cm.matches.length > 0) {
            const seen = new Set(matches.map((m) => m.id));
            const merged = [...matches, ...cm.matches.filter((m) => !seen.has(m.id))];
            matches = sortLiveMatches(merged);
            info = cm.info || info;
            endpointUsed = 'cricScore+currentMatches';
          }
        } catch {
          // keep cricScore result cleanly
        }
      }

      cache = {
        matches,
        endpointUsed,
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
    }
  }

  async function getLiveMatches({ forceRefresh = false } = {}) {
    if (!isConfigured()) {
      return {
        configured: false,
        provider: 'cricketdata.org',
        endpointUsed: null,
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

  const matchInfoCache = new Map(); // matchId -> { data, cachedAt }

  async function getMatchInfo(matchId, { forceRefresh = false } = {}) {
    if (!isConfigured()) {
      return { configured: false, match: null, error: 'CRICKET_API_KEY is not configured.' };
    }
    const cleanId = String(matchId || '').trim();
    if (!cleanId) return { configured: true, match: null, error: 'Match ID required.' };

    const cachedEntry = matchInfoCache.get(cleanId);
    const age = cachedEntry ? Date.now() - cachedEntry.cachedAt : Infinity;
    if (cachedEntry && age < MATCH_INFO_CACHE_MS && !forceRefresh) {
      return {
        configured: true,
        cached: true,
        quota: cache.quota,
        cachedAt: new Date(cachedEntry.cachedAt).toISOString(),
        match: cachedEntry.data
      };
    }

    const key = apiKey.trim();
    const payload = await requestJson(
      `${baseUrl}/match_info?apikey=${encodeURIComponent(key)}&id=${encodeURIComponent(cleanId)}`
    );
    const normalized = normalizeExternalMatch(payload.data);
    const info = payload.info || {};
    const quota = {
      hitsToday: Number(info.hitsToday ?? cache.quota?.hitsToday ?? 0),
      hitsLimit: Number(info.hitsLimit ?? cache.quota?.hitsLimit ?? 100)
    };
    cache = { ...cache, quota };

    const now = Date.now();
    matchInfoCache.set(cleanId, { data: normalized, cachedAt: now });

    // Also update this match inside the main list cache so UI stays in sync!
    if (normalized) {
      cache = {
        ...cache,
        matches: sortLiveMatches(
          cache.matches.map((m) => (m.id === normalized.id ? { ...m, ...normalized, series: m.series } : m))
        )
      };
    }

    return {
      configured: true,
      cached: false,
      quota,
      cachedAt: new Date(now).toISOString(),
      match: normalized
    };
  }

  return { isConfigured, getLiveMatches, getMatchInfo };
}
