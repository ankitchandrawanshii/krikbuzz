import { API_BASE } from '../config/env.js';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const OFFLINE_CACHE_PREFIX = 'krikbuzz_match_cache_';

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuth(token, user) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage quota errors
  }
}

export function clearAuth() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}

export function saveOfflineMatchCache(matchId, payload) {
  try {
    localStorage.setItem(
      `${OFFLINE_CACHE_PREFIX}${matchId}`,
      JSON.stringify({ ...payload, cachedAt: new Date().toISOString() })
    );
  } catch {
    // ignore
  }
}

export function loadOfflineMatchCache(matchId) {
  try {
    const raw = localStorage.getItem(`${OFFLINE_CACHE_PREFIX}${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' };
  const authToken = token ?? getStoredToken();
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const contentType = res.headers.get('content-type') || '';
  if (res.ok && !contentType.includes('application/json')) {
    throw new ApiError(
      `API misconfigured: "${url}" returned ${contentType || 'non-JSON'} instead of JSON. Set VITE_API_URL to your backend URL and redeploy the frontend.`,
      502,
      null
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data;
}

export const api = {
  health: () => apiRequest('/api/health'),
  signup: (payload) => apiRequest('/api/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => apiRequest('/api/auth/login', { method: 'POST', body: payload }),
  me: () => apiRequest('/api/auth/me'),
  listMatches: () => apiRequest('/api/matches'),
  getMatch: (matchId) => apiRequest(`/api/matches/${encodeURIComponent(matchId)}`),
  getBalls: (matchId, since = 0) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`),
  submitPrediction: (matchId, payload) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: payload
    }),
  getMyPredictions: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`),
  getLeaderboard: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
  getChat: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=60`),
  sendChat: (matchId, text) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      body: { text }
    }),
  askMatch: (matchId, question) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: { question }
    }),
  simulate: (matchId, payload) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
      method: 'POST',
      body: payload
    }),
  getSummaries: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/summaries`),
  getLiveMatches: () => apiRequest('/api/live-matches'),
  refreshLiveMatches: () => apiRequest('/api/live-matches/refresh', { method: 'POST' }),
  getLiveMatchInfo: (matchId, refresh = false) =>
    apiRequest(`/api/live-matches/${encodeURIComponent(matchId)}${refresh ? '?refresh=true' : ''}`)
};
