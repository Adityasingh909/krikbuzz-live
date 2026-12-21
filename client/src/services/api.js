import axios from 'axios';

const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 5000,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Calls the Day 1 backend health check endpoint (`GET /api/health`).
 * Returns `{ status: 'ok' }` when the Express server is reachable.
 */
export async function checkBackendHealth() {
  const response = await api.get('/health');
  return response.data;
}

export default api;
