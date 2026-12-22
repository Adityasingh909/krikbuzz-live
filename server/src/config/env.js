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

const rawClientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
const clientUrls = rawClientUrl
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port,
  clientUrl: clientUrls[0] || 'http://localhost:5173',
  clientUrls: clientUrls.length > 0 ? clientUrls : ['http://localhost:5173'],
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
  simulatorIntervalMs,
  wsHeartbeatIntervalMs,
  wsMaxConnections,
  wsMaxConnectionsPerMatch,
  wsReplayBatchSize,
  wsMaxBufferedBytes,
};

module.exports = env;
