import axios from 'axios';

const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const WS_BASE_URL = import.meta.env.VITE_WS_URL || '';

const AUTH_STORAGE_KEY = 'krikbuzz_auth';
export const AUTH_CHANGED_EVENT = 'krikbuzz-auth-changed';

export function getStoredAuth() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
      return { token: null, user: null };
    }
    const parsed = JSON.parse(raw);
    return {
      token: parsed?.token || null,
      user: parsed?.user || null,
    };
  } catch {
    return { token: null, user: null };
  }
}

export function setStoredAuth({ token, user }) {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token, user }));
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

export function clearStoredAuth() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 5000,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const { token } = getStoredAuth();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

/**
 * Calls GET /api/health -> { status: "ok" }.
 */
export async function checkBackendHealth() {
  const response = await api.get('/health');
  return response.data;
}

export async function signupUser({ name, email, password }) {
  const response = await api.post('/auth/signup', { name, email, password });
  return response.data;
}

export async function loginUser({ email, password }) {
  const response = await api.post('/auth/login', { email, password });
  return response.data;
}

export async function fetchCurrentUser() {
  const response = await api.get('/auth/me');
  return response.data;
}

export async function fetchMatches() {
  const response = await api.get('/matches');
  return response.data;
}

export async function fetchMatchById(matchId) {
  const response = await api.get(`/matches/${encodeURIComponent(matchId)}`);
  return response.data;
}

export async function fetchMatchBalls(matchId, since = 0) {
  const response = await api.get(
    `/matches/${encodeURIComponent(matchId)}/balls`,
    {
      params: { since },
    }
  );
  return response.data;
}

export async function fetchMatchPredictions(matchId) {
  const response = await api.get(
    `/matches/${encodeURIComponent(matchId)}/predictions`
  );
  return response.data;
}

export async function submitMatchPrediction(matchId, { innings, over, bucket }) {
  const response = await api.post(
    `/matches/${encodeURIComponent(matchId)}/predictions`,
    { innings, over, bucket }
  );
  return response.data;
}

export async function fetchMatchLeaderboard(matchId) {
  const response = await api.get(
    `/matches/${encodeURIComponent(matchId)}/leaderboard`
  );
  return response.data;
}

export async function fetchMatchChatHistory(
  matchId,
  { limit = 50, before = null } = {}
) {
  const params = { limit };
  if (before) {
    params.before = before;
  }
  const response = await api.get(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    { params }
  );
  return response.data;
}

export async function postMatchChatMessage(matchId, text) {
  const response = await api.post(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    { text },
    { timeout: 10000 }
  );
  return response.data;
}

export async function askMatchAssistant(matchId, question) {
  const response = await api.post(
    `/matches/${encodeURIComponent(matchId)}/ask`,
    { question },
    { timeout: 10000 }
  );
  return response.data;
}

/**
 * Builds the /ws?matchId=...&since=... WebSocket URL from VITE_WS_URL or VITE_API_URL.
 */
export function buildMatchWebSocketUrl(matchId, since = 0) {
  const wsOrigin = WS_BASE_URL
    ? new URL(WS_BASE_URL, window.location.origin)
    : new URL(API_BASE_URL, window.location.origin);

  wsOrigin.protocol = wsOrigin.protocol === 'https:' ? 'wss:' : 'ws:';
  wsOrigin.pathname = wsOrigin.pathname.replace(/\/api\/?$/, '') + '/ws';
  wsOrigin.search = '';
  wsOrigin.searchParams.set('matchId', matchId);
  wsOrigin.searchParams.set('since', String(since));
  return wsOrigin.toString();
}

export default api;
