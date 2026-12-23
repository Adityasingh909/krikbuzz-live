const path = require('path');
const dotenv = require('dotenv');

// Always load server/.env even if Node is launched from the monorepo root.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const parsedPort = Number(process.env.PORT);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5000;

const parsedSimulatorInterval = Number(process.env.SIMULATOR_INTERVAL_MS);
const simulatorIntervalMs =
  Number.isInteger(parsedSimulatorInterval) && parsedSimulatorInterval >= 100
    ? parsedSimulatorInterval
    : 3000;

const parsedHeartbeatInterval = Number(process.env.WS_HEARTBEAT_INTERVAL_MS);
const wsHeartbeatIntervalMs =
  Number.isInteger(parsedHeartbeatInterval) && parsedHeartbeatInterval >= 1000
    ? parsedHeartbeatInterval
    : 30000;

const parsedMaxWs = Number(process.env.WS_MAX_CONNECTIONS);
const wsMaxConnections =
  Number.isInteger(parsedMaxWs) && parsedMaxWs > 0 ? parsedMaxWs : 500;

const parsedMaxWsPerMatch = Number(process.env.WS_MAX_CONNECTIONS_PER_MATCH);
const wsMaxConnectionsPerMatch =
  Number.isInteger(parsedMaxWsPerMatch) && parsedMaxWsPerMatch > 0
    ? parsedMaxWsPerMatch
    : 200;

const parsedReplayBatchSize = Number(process.env.WS_REPLAY_BATCH_SIZE);
const wsReplayBatchSize =
  Number.isInteger(parsedReplayBatchSize) && parsedReplayBatchSize > 0
    ? parsedReplayBatchSize
    : 100;

const parsedMaxBufferedBytes = Number(process.env.WS_MAX_BUFFERED_BYTES);
const wsMaxBufferedBytes =
  Number.isInteger(parsedMaxBufferedBytes) && parsedMaxBufferedBytes >= 1024
    ? parsedMaxBufferedBytes
    : 1024 * 1024;

const parsedChatRateMax = Number(process.env.CHAT_RATE_LIMIT_MAX);
const chatRateLimitMax =
  Number.isInteger(parsedChatRateMax) && parsedChatRateMax > 0
    ? parsedChatRateMax
    : 5;

const parsedChatRateWindow = Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS);
const chatRateLimitWindowMs =
  Number.isInteger(parsedChatRateWindow) && parsedChatRateWindow >= 100
    ? parsedChatRateWindow
    : 10000;

const chatRateLimitMaxKeys =
  Number.isInteger(Number(process.env.CHAT_RATE_LIMIT_MAX_KEYS)) &&
  Number(process.env.CHAT_RATE_LIMIT_MAX_KEYS) > 0
    ? Number(process.env.CHAT_RATE_LIMIT_MAX_KEYS)
    : 10000;

const parsedModerationTimeout = Number(process.env.GEMINI_MODERATION_TIMEOUT_MS);
const geminiModerationTimeoutMs =
  Number.isInteger(parsedModerationTimeout) && parsedModerationTimeout >= 20
    ? parsedModerationTimeout
    : 8000;

const parsedCommentaryTimeout = Number(process.env.GEMINI_COMMENTARY_TIMEOUT_MS);
const geminiCommentaryTimeoutMs =
  Number.isInteger(parsedCommentaryTimeout) && parsedCommentaryTimeout >= 20
    ? parsedCommentaryTimeout
    : 8000;

const parsedCommentaryPollMs = Number(process.env.COMMENTARY_POLL_INTERVAL_MS);
const commentaryPollIntervalMs =
  Number.isInteger(parsedCommentaryPollMs) && parsedCommentaryPollMs >= 20
    ? parsedCommentaryPollMs
    : 1000;

const parsedCommentaryMaxAttempts = Number(process.env.COMMENTARY_MAX_ATTEMPTS);
const commentaryMaxAttempts =
  Number.isInteger(parsedCommentaryMaxAttempts) &&
  parsedCommentaryMaxAttempts >= 1
    ? parsedCommentaryMaxAttempts
    : 3;

const parsedCommentaryBackoffMs = Number(process.env.COMMENTARY_BASE_BACKOFF_MS);
const commentaryBaseBackoffMs =
  Number.isInteger(parsedCommentaryBackoffMs) && parsedCommentaryBackoffMs >= 10
    ? parsedCommentaryBackoffMs
    : 1000;

const parsedAskRateMax = Number(process.env.ASK_RATE_LIMIT_MAX);
const askRateLimitMax =
  Number.isInteger(parsedAskRateMax) && parsedAskRateMax > 0
    ? parsedAskRateMax
    : 10;

const parsedAskRateWindow = Number(process.env.ASK_RATE_LIMIT_WINDOW_MS);
const askRateLimitWindowMs =
  Number.isInteger(parsedAskRateWindow) && parsedAskRateWindow >= 100
    ? parsedAskRateWindow
    : 60000;

const parsedAskTimeout = Number(process.env.GEMINI_ASK_TIMEOUT_MS);
const geminiAskTimeoutMs =
  Number.isInteger(parsedAskTimeout) && parsedAskTimeout >= 20
    ? parsedAskTimeout
    : 8000;

const parsedAuthLoginRateMax = Number(process.env.AUTH_LOGIN_RATE_LIMIT_MAX);
const authLoginRateLimitMax =
  Number.isInteger(parsedAuthLoginRateMax) && parsedAuthLoginRateMax > 0
    ? parsedAuthLoginRateMax
    : 10;

const parsedAuthLoginRateWindow = Number(
  process.env.AUTH_LOGIN_RATE_LIMIT_WINDOW_MS
);
const authLoginRateLimitWindowMs =
  Number.isInteger(parsedAuthLoginRateWindow) && parsedAuthLoginRateWindow >= 100
    ? parsedAuthLoginRateWindow
    : 15 * 60 * 1000;

const parsedAuthSignupRateMax = Number(process.env.AUTH_SIGNUP_RATE_LIMIT_MAX);
const authSignupRateLimitMax =
  Number.isInteger(parsedAuthSignupRateMax) && parsedAuthSignupRateMax > 0
    ? parsedAuthSignupRateMax
    : 10;

const parsedAuthSignupRateWindow = Number(
  process.env.AUTH_SIGNUP_RATE_LIMIT_WINDOW_MS
);
const authSignupRateLimitWindowMs =
  Number.isInteger(parsedAuthSignupRateWindow) &&
  parsedAuthSignupRateWindow >= 100
    ? parsedAuthSignupRateWindow
    : 15 * 60 * 1000;

const parsedAuthRateMaxKeys = Number(process.env.AUTH_RATE_LIMIT_MAX_KEYS);
const authRateLimitMaxKeys =
  Number.isInteger(parsedAuthRateMaxKeys) && parsedAuthRateMaxKeys > 0
    ? parsedAuthRateMaxKeys
    : 10000;

const rawClientUrlEnv = (process.env.CLIENT_URL || '').trim();
const rawClientUrl = rawClientUrlEnv || 'http://localhost:5173';
const clientUrls = rawClientUrl
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  trustProxy: process.env.TRUST_PROXY === 'true',
  port,
  clientUrl: clientUrls[0] || 'http://localhost:5173',
  clientUrls: clientUrls.length > 0 ? clientUrls : ['http://localhost:5173'],
  hasExplicitClientUrl: Boolean(rawClientUrlEnv),
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModerationModel:
    process.env.GEMINI_MODERATION_MODEL || 'gemini-2.5-flash',
  geminiModerationTimeoutMs,
  geminiCommentaryModel:
    process.env.GEMINI_COMMENTARY_MODEL || 'gemini-2.5-flash',
  geminiCommentaryTimeoutMs,
  geminiAskModel: process.env.GEMINI_ASK_MODEL || 'gemini-2.5-flash',
  geminiAskTimeoutMs,
  askRateLimitMax,
  askRateLimitWindowMs,
  commentaryWorkerEnabled: process.env.COMMENTARY_WORKER_ENABLED !== 'false',
  commentaryPollIntervalMs,
  commentaryMaxAttempts,
  commentaryBaseBackoffMs,
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
  simulatorIntervalMs,
  wsHeartbeatIntervalMs,
  wsMaxConnections,
  wsMaxConnectionsPerMatch,
  wsReplayBatchSize,
  wsMaxBufferedBytes,
  chatRateLimitMax,
  chatRateLimitWindowMs,
  chatRateLimitMaxKeys,
  authLoginRateLimitMax,
  authLoginRateLimitWindowMs,
  authSignupRateLimitMax,
  authSignupRateLimitWindowMs,
  authRateLimitMaxKeys,
  redisUrl: process.env.REDIS_URL || '',
};

/**
 * Validates required environment configuration for production startup without printing secret values.
 */
function validateProductionEnv(config = env) {
  if (config.nodeEnv !== 'production') {
    return { valid: true, errors: [] };
  }

  const errors = [];
  if (!config.databaseUrl || !config.databaseUrl.trim()) {
    errors.push('DATABASE_URL must be configured in production.');
  }
  if (!config.jwtSecret || config.jwtSecret.trim().length < 32) {
    errors.push(
      'JWT_SECRET must be configured with at least 32 characters in production.'
    );
  }
  if (!config.hasExplicitClientUrl || config.clientUrls.length === 0) {
    errors.push('CLIENT_URL must be explicitly configured in production.');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

env.validateProductionEnv = validateProductionEnv;

module.exports = env;
