const path = require('path');
const dotenv = require('dotenv');

// Always load server/.env even if Node is launched from the monorepo root.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const parsedPort = Number(process.env.PORT);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5000;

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
};

module.exports = env;
